"use server";

import { getLocale } from "next-intl/server";
import {
  autocompleteAddress,
  isPlacesEnabled,
  resolveAddress,
  type AddressSuggestion,
  type ResolvedAddress,
} from "./places";

/**
 * Server actions in front of the Places API — therapist note #7.
 *
 * They exist so the API key never reaches the browser: the address field is a
 * client component, and calling Google from it would mean shipping a
 * NEXT_PUBLIC_ key that anyone could lift out of the bundle.
 *
 * `configured` travels with the suggestions so the field can decide, from its
 * first request, whether to show Google-backed suggestions or fall back to the
 * static city list. The key is still outstanding with the client, so that
 * fallback is the live path today.
 */

export interface AddressSearchResult {
  configured: boolean;
  suggestions: AddressSuggestion[];
}

export async function searchAddresses(
  input: string,
  sessionToken?: string
): Promise<AddressSearchResult> {
  if (!isPlacesEnabled()) {
    return { configured: false, suggestions: [] };
  }

  const locale = await getLocale();
  const suggestions = await autocompleteAddress(input, {
    sessionToken,
    languageCode: locale,
  });

  return { configured: true, suggestions };
}

export async function resolveAddressSelection(
  placeId: string,
  sessionToken?: string
): Promise<ResolvedAddress | null> {
  const locale = await getLocale();
  return resolveAddress(placeId, { sessionToken, languageCode: locale });
}
