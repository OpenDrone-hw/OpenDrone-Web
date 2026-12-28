import {createContext, useContext} from 'react';

/*
 * The state of the menu drawer, apart from its component: a saved text that the
 * drawer shows replaces Aside.tsx in the running page, and a context made there
 * would be a new one without a provider.
 */

/**
 * The only aside left is the mobile menu drawer. The cart drawer went
 * with the local cart (the cart icon links to the shop) and the search
 * drawer with predictive search (the listing filters client-side), so
 * their types are gone rather than kept as dead states.
 */
export type AsideType = 'mobile' | 'closed';

type AsideContextValue = {
  type: AsideType;
  /** True while the aside is open as a non-modal hover preview. */
  preview: boolean;
  open: (mode: AsideType) => void;
  /** Open as a non-modal hover preview: no focus steal, no focus trap, no
   *  aria-modal, no body scroll-lock - until the visitor interacts inside
   *  the panel, at which point it upgrades ("pins") to a full modal. */
  openPreview: (mode: AsideType) => void;
  /** Upgrade the current preview to full modal behavior. */
  pin: () => void;
  close: () => void;
};

export const AsideContext = createContext<AsideContextValue | null>(null);

export function useAside() {
  const aside = useContext(AsideContext);
  if (!aside) {
    throw new Error('useAside must be used within an AsideProvider');
  }
  return aside;
}
