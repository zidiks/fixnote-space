import { beforeEach, describe, expect, it, vi } from 'vitest'
import { track } from './analytics'
import { checkCardPayment, startCardPayment, useCardPayment } from './card-payment'
import { closePaymentDialog, paymentStarted } from './payment'
import { toPlanInfo, usePlan } from './plan'

const api = vi.hoisted(() => ({ cardCheckout: vi.fn(), orderStatus: vi.fn() }))
vi.mock('./analytics', () => ({ track: vi.fn() }))
vi.mock('./account/account', () => ({
  billingApi: () => api,
  refreshPlan: vi.fn(),
  runSync: vi.fn(),
  useAccount: { subscribe: vi.fn() },
}))

describe('checkout events', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    usePlan.setState({ info: null })
    useCardPayment.setState({ open: false, phase: 'waiting', order: null, until: null })
    api.cardCheckout.mockResolvedValue({
      order: 'private-order',
      url: 'https://example.test/secret',
    })
  })

  it('counts a card confirmation once across concurrent polling, without order or URL', async () => {
    await startCardPayment('month', async () => {})
    api.orderStatus
      .mockResolvedValueOnce({ status: 'pending' })
      .mockResolvedValue({ status: 'paid' })
    await checkCardPayment()
    expect(vi.mocked(track).mock.calls).toEqual([['checkout_started'], ['checkout_opened']])
    await Promise.all([checkCardPayment(), checkCardPayment()])
    await checkCardPayment()
    expect(vi.mocked(track).mock.calls).toEqual([
      ['checkout_started'],
      ['checkout_opened'],
      ['checkout_paid'],
    ])
  })

  it('reports a checkout failure without leaking its message or changing error handling', async () => {
    const error = new Error('private payment details')
    api.cardCheckout.mockRejectedValueOnce(error)
    await expect(startCardPayment('year', async () => {})).rejects.toBe(error)
    expect(vi.mocked(track).mock.calls).toEqual([['checkout_started'], ['checkout_failed']])
  })

  it('keeps a blocked payment page available for retry and records expiry separately', async () => {
    await startCardPayment('month', async () => {
      throw new Error('blocked')
    })
    expect(useCardPayment.getState().phase).toBe('waiting')
    api.orderStatus.mockResolvedValueOnce({ status: 'expired' })
    await checkCardPayment()
    expect(vi.mocked(track).mock.calls).toEqual([
      ['checkout_started'],
      ['checkout_failed'],
      ['checkout_expired'],
    ])
  })

  it('requires a pending subscription and an active plan, ignoring gifts and trials', () => {
    const plan = (status: string) => usePlan.setState({ info: toPlanInfo({ plan: 'pro', status }) })
    plan('active')
    paymentStarted()
    plan('bonus')
    plan('trialing')
    expect(track).not.toHaveBeenCalled()
    plan('active')
    plan('active')
    expect(vi.mocked(track).mock.calls).toEqual([['checkout_paid']])
    closePaymentDialog()
  })
})
