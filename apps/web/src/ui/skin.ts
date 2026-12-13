import { createContext, useContext } from 'react';

/**
 * The citizen portal has its own look ("Modern Khmer civic"). Its Shell provides `true`; shared components (Card,
 * Button, Input, Kidc, the ID card) read it to restyle themselves there, with no new props and no change elsewhere.
 */
export const PortalSkin = createContext(false);
export const usePortalSkin = () => useContext(PortalSkin);
