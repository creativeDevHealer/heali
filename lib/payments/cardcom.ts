/**
 * Thin wrapper around CardCom's v11 JSON API.
 *
 * Integration shape:
 *   1. createLowProfile() — opens a hosted payment session and returns the URL
 *      the payer is sent to. The operation decides what happens there:
 *      "CreateTokenOnly" saves the card without charging (patient bookings are
 *      charged later, on approval; an organisation saves a card for its monthly
 *      plan), "ChargeAndCreateToken" charges now and keeps the card (an
 *      organisation paying for a gift send).
 *   2. getLowProfileResult() — called when the payer returns (and from the
 *      webhook); verifies the session server-to-server and reads the token,
 *      the transaction and our reference back.
 *   3. chargeToken() — charges a saved token server-side: a booking on
 *      approval, an organisation's plan on the 1st of each month.
 *   4. refundTransaction() — called on cancellation >24h before treatment.
 *
 * A charge can ask CardCom to issue the tax invoice and receipt and email it
 * to the payer (`document` / `createInvoice`).
 *
 * All calls are guarded by `isCardcomEnabled()` — when the flag is false the
 * flows keep using their mock path, so nothing is charged until
 * CARDCOM_ENABLED=true.
 */

const CARDCOM_BASE_URL = "https://secure.cardcom.solutions/api/v11";

export function isCardcomEnabled(): boolean {
  if (process.env.CARDCOM_ENABLED === "false") return false;
  if (process.env.CARDCOM_ENABLED === "true") return true;
  return Boolean(
    process.env.CARDCOM_TERMINAL_NUMBER &&
      process.env.CARDCOM_API_NAME &&
      process.env.CARDCOM_API_PASSWORD
  );
}

function requireConfig() {
  const terminal = process.env.CARDCOM_TERMINAL_NUMBER;
  const apiName = process.env.CARDCOM_API_NAME;
  const apiPassword = process.env.CARDCOM_API_PASSWORD;
  if (!terminal || !apiName || !apiPassword) {
    throw new Error("CardCom is enabled but missing env vars (CARDCOM_TERMINAL_NUMBER / CARDCOM_API_NAME / CARDCOM_API_PASSWORD)");
  }
  return { terminal: Number(terminal), apiName, apiPassword };
}

type CardcomResult<T> = { success: true; data: T } | { success: false; error: string };

async function postJson<T>(path: string, body: Record<string, unknown>): Promise<CardcomResult<T>> {
  try {
    const res = await fetch(`${CARDCOM_BASE_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as Record<string, unknown>;
    // CardCom returns ResponseCode = 0 for success; non-zero with Description for failures.
    const responseCode = json.ResponseCode as number | undefined;
    if (responseCode !== 0) {
      const description = (json.Description as string) ?? `CardCom error ${responseCode}`;
      return { success: false, error: description };
    }
    return { success: true, data: json as T };
  } catch (err) {
    console.error(`[cardcom] ${path} threw:`, err);
    return { success: false, error: "CardCom request failed" };
  }
}

/** A tax invoice + receipt CardCom issues for the charge and emails to the payer. */
interface InvoiceDocument {
  /** The name the invoice is made out to (an organisation's legal name). */
  name: string;
  email: string;
  description: string;
}

function documentFor(invoice: InvoiceDocument, amount: number) {
  return {
    DocumentTypeToCreate: "TaxInvoiceAndReceipt",
    Name: invoice.name,
    Email: invoice.email,
    IsSendByEmail: true,
    Language: "he",
    Products: [{ Description: invoice.description, UnitCost: amount, Quantity: 1 }],
  };
}

interface CreateLowProfileParams {
  /** Shekels, with decimals — not agorot. */
  amount: number;
  /** Our internal reference, echoed back by CardCom. */
  returnValue: string;
  productName: string;
  successRedirectUrl: string;
  failedRedirectUrl: string;
  webHookUrl: string;
  operation?: "ChargeAndCreateToken" | "CreateTokenOnly" | "ChargeOnly";
  /** Optional customer details shown on the payment page */
  customer?: {
    fullName?: string;
    email?: string;
    phone?: string;
  };
  /** Issue a tax invoice + receipt for the charge (charging operations only). */
  document?: InvoiceDocument;
}

interface LowProfileCreateResponse {
  LowProfileId: string;
  Url: string;
}

export async function createLowProfile(
  params: CreateLowProfileParams
): Promise<CardcomResult<{ lowProfileId: string; url: string }>> {
  const cfg = requireConfig();
  const body: Record<string, unknown> = {
    TerminalNumber: cfg.terminal,
    ApiName: cfg.apiName,
    ReturnValue: params.returnValue,
    Amount: params.amount,
    ProductName: params.productName,
    Language: "he",
    ISOCoinId: 1, // ILS
    SuccessRedirectUrl: params.successRedirectUrl,
    FailedRedirectUrl: params.failedRedirectUrl,
    WebHookUrl: params.webHookUrl,
    Operation: params.operation ?? "CreateTokenOnly",
  };
  if (params.customer) {
    body.UIDefinition = {
      CustomerName: params.customer.fullName,
      CustomerEmail: params.customer.email,
      CustomerPhone: params.customer.phone,
    };
  }
  if (params.document) body.Document = documentFor(params.document, params.amount);
  const result = await postJson<LowProfileCreateResponse>("/LowProfile/Create", body);
  if (!result.success) return result;
  return {
    success: true,
    data: {
      lowProfileId: result.data.LowProfileId,
      url: result.data.Url,
    },
  };
}

interface LowProfileGetResultResponse {
  TranzactionId?: number;
  TokenInfo?: {
    Token: string;
    TokenExDate?: string;
    CardOwnerEmail?: string;
  };
  TranzactionInfo?: {
    ResponseCode?: number;
    TranzactionId?: number;
    Amount?: number;
  };
  ReturnValue: string;
}

export interface LowProfileResult {
  token?: string;
  /** The card's expiry as CardCom reports it for the token (e.g. "20291231"). */
  tokenExpiry?: string;
  /** Set only when money actually moved — a charging session that succeeded. */
  transactionId?: string;
  /** The amount CardCom charged, when it reports one. */
  chargedAmount?: number;
  returnValue: string;
}

/**
 * Fetch the result of a Low Profile session. Called from the success
 * redirect handler and the webhook to verify what CardCom claims, server-side.
 */
export async function getLowProfileResult(lowProfileId: string): Promise<CardcomResult<LowProfileResult>> {
  const cfg = requireConfig();
  const result = await postJson<LowProfileGetResultResponse>("/LowProfile/GetLpResult", {
    TerminalNumber: cfg.terminal,
    ApiName: cfg.apiName,
    LowProfileId: lowProfileId,
  });
  if (!result.success) return result;

  const info = result.data.TranzactionInfo;
  const transactionId = result.data.TranzactionId ?? info?.TranzactionId;
  // A transaction id alone isn't proof of payment when CardCom also reports the
  // transaction's own response code — only a 0 there is a completed charge.
  const charged = Boolean(transactionId) && (info?.ResponseCode === undefined || info.ResponseCode === 0);

  return {
    success: true,
    data: {
      token: result.data.TokenInfo?.Token,
      tokenExpiry: result.data.TokenInfo?.TokenExDate,
      transactionId: charged ? String(transactionId) : undefined,
      chargedAmount: info?.Amount,
      returnValue: result.data.ReturnValue,
    },
  };
}

interface ChargeTokenParams {
  /** Token previously captured via Low Profile */
  token: string;
  amount: number;
  /** Our internal reference (a booking id, or a retainer charge id) */
  returnValue: string;
  productName: string;
  /** If true, ask CardCom to auto-issue a tax invoice */
  createInvoice?: boolean;
  customer?: { fullName?: string; email?: string };
}

interface ChargeTokenResponse {
  TranzactionId: number;
  ConfirmationNumber?: string;
}

export async function chargeToken(
  params: ChargeTokenParams
): Promise<CardcomResult<{ transactionId: string }>> {
  const cfg = requireConfig();
  const body: Record<string, unknown> = {
    TerminalNumber: cfg.terminal,
    ApiName: cfg.apiName,
    ApiPassword: cfg.apiPassword,
    TokenToCharge: {
      Token: params.token,
      Amount: params.amount,
    },
    ReturnValue: params.returnValue,
    ProductName: params.productName,
    ISOCoinId: 1,
  };
  if (params.createInvoice) {
    body.Document = documentFor(
      {
        name: params.customer?.fullName ?? "",
        email: params.customer?.email ?? "",
        description: params.productName,
      },
      params.amount
    );
  }
  const result = await postJson<ChargeTokenResponse>("/Transactions/Transaction", body);
  if (!result.success) return result;
  return { success: true, data: { transactionId: String(result.data.TranzactionId) } };
}

/**
 * Refund a previous transaction. If amount is omitted, refunds in full.
 */
export async function refundTransaction(params: {
  transactionId: string;
  amount?: number;
}): Promise<CardcomResult<{ refundTransactionId: string }>> {
  const cfg = requireConfig();
  const body: Record<string, unknown> = {
    TerminalNumber: cfg.terminal,
    ApiName: cfg.apiName,
    ApiPassword: cfg.apiPassword,
    TranzactionId: Number(params.transactionId),
  };
  if (params.amount !== undefined) body.PartialSum = params.amount;
  const result = await postJson<{ TranzactionId: number }>("/Transactions/RefundByTransactionId", body);
  if (!result.success) return result;
  return { success: true, data: { refundTransactionId: String(result.data.TranzactionId) } };
}
