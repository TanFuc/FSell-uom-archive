import { getTransferContent, getVietQrUrl } from './payment-qr'

describe('dynamic transfer QR', () => {
  const templates = [
    { id: 'order', name: 'Order', content: 'UOM {orderNumber}' },
    { id: 'amount', name: 'Amount', content: '{orderNumber} {totalVND}' },
  ]

  it('encodes the selected memo and exact order amount', () => {
    const memo = getTransferContent(templates, 'amount', 'UOM-123456', 150000)
    const qr = getVietQrUrl('MB', '0123456789', 'UOM ARCHIVE', 150000, memo)

    expect(memo).toBe('UOM-123456 150000')
    expect(qr).not.toBeNull()
    const url = new URL(qr!)
    expect(url.pathname).toBe('/image/MB-0123456789-compact.svg')
    expect(url.searchParams.get('amount')).toBe('150000')
    expect(url.searchParams.get('addInfo')).toBe(memo)
    expect(url.searchParams.get('accountName')).toBe('UOM ARCHIVE')
  })

  it('creates different QR data for different orders and rejects incomplete bank settings', () => {
    const first = getVietQrUrl(
      'MB',
      '0123456789',
      'UOM ARCHIVE',
      150000,
      getTransferContent(templates, 'order', 'UOM-123456', 150000),
    )
    const second = getVietQrUrl(
      'MB',
      '0123456789',
      'UOM ARCHIVE',
      175000,
      getTransferContent(templates, 'order', 'UOM-654321', 175000),
    )

    expect(first).not.toBe(second)
    expect(getVietQrUrl('', '0123456789', 'UOM ARCHIVE', 150000, 'UOM-123456')).toBeNull()
    expect(getVietQrUrl('MB', '', 'UOM ARCHIVE', 150000, 'UOM-123456')).toBeNull()
  })
})
