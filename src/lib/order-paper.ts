/** Paper sizes verified for new orders on the active Brother DCP-T220 queue. */
export const ORDER_PAPER_OPTIONS = ['A4' /*, 'F4' */] as const

export function isOrderPaperAvailable(size: 'A4' | 'F4') {
  return size === 'A4'
}