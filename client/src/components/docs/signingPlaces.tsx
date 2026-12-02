'use client';

import { createContext, useContext } from 'react';
import type { DocumentSeal } from '@/lib/docs/seals';

/** What the places to sign in a document need to know: the marks already applied, and how this person signs one. */
export interface SigningPlaces {
  seals: Pick<DocumentSeal, 'id' | 'field_id' | 'mark' | 'mark_image' | 'signer_name' | 'created_at'>[];
  /** Whether this person may sign that place now. */
  canSign: (fieldId: string) => boolean;
  onSign: (fieldId: string) => void;
}

const Places = createContext<SigningPlaces>({ seals: [], canSign: () => false, onSign: () => undefined });
export const SigningPlacesProvider = Places.Provider;
export const useSigningPlaces = (): SigningPlaces => useContext(Places);
