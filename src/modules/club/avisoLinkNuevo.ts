/** El link del portal cambió (QR nuevo, o socio que pasa a anfitrión): el manager lo tiene que mandar en el momento. */
export const avisoLinkNuevo = (apple: boolean) => 'Mandale ahora el link nuevo de su portal («⎘ Link del portal»): el anterior ya no abre.' +
  (apple ? ' Si tiene la tarjeta en Apple Wallet, tiene que agregarla de nuevo desde ese link.' : '')
