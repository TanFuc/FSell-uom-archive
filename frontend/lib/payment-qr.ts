export type TransferTemplate = { id: string; name: string; content: string }

export function getTransferContent(
  templates: TransferTemplate[] | undefined,
  activeTemplateId: string | null | undefined,
  orderNumber: string,
  totalVND: number,
): string {
  const template =
    templates?.find((item) => item.id === activeTemplateId)?.content || '{orderNumber}'
  return template
    .replaceAll('{orderNumber}', orderNumber)
    .replaceAll('{totalVND}', String(totalVND))
}

export function getVietQrUrl(
  bankId: string | null | undefined,
  accountNumber: string | null | undefined,
  accountHolder: string | null | undefined,
  amount: number,
  transferContent: string,
): string | null {
  const bank = bankId?.trim()
  const account = accountNumber?.trim()
  if (!bank || !account || !Number.isSafeInteger(amount) || amount <= 0 || amount > 9999999999999)
    return null

  const query = new URLSearchParams({
    amount: String(amount),
    addInfo: transferContent,
    accountName: accountHolder?.trim() || '',
  })
  return `https://img.vietqr.io/image/${encodeURIComponent(bank)}-${encodeURIComponent(account)}-compact.svg?${query.toString()}`
}
