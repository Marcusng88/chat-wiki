import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import HITLCard from '@/components/HITLCard'
import type { HITLMessage } from '@/lib/types'

it('keeps the selected source and lets the user retry a failed review', async () => {
  const message: HITLMessage = {
    role: 'hitl', id: 'fixture-review', title: 'Review sources', ts: '12:00',
    conflictId: '6b31c8cc-772c-457a-8464-d91bc9700a01',
    reviewId: '6b31c8cc-772c-457a-8464-d91bc9700b01',
    conflictType: 'contradictory', explanation: 'The sources disagree.',
    sources: [{ id: 'a', name: 'Source A', date: '2026' }, { id: 'b', name: 'Source B', date: '2026' }],
    recommend: 'Choose a source', recommendedId: 'a',
  }
  const review = Promise.withResolvers<boolean>()
  const onResolve = vi.fn().mockReturnValueOnce(review.promise).mockResolvedValueOnce(true)
  render(<HITLCard msg={message} onResolve={onResolve} />)
  const source = screen.getByRole('button', { name: /source b/i })
  fireEvent.click(source)
  expect(source).toHaveAttribute('aria-pressed', 'true')

  const submit = screen.getByRole('button', { name: /use this one/i })
  fireEvent.click(submit)
  expect(submit).toBeDisabled()
  expect(screen.queryByText(/saved your choice/i)).toBeNull()
  review.resolve(false)
  expect(await screen.findByRole('alert')).toHaveTextContent(/try again/i)
  expect(source).toHaveAttribute('aria-pressed', 'true')

  fireEvent.click(submit)
  await waitFor(() => expect(screen.getByText(/saved your choice/i)).toBeInTheDocument())
  expect(onResolve).toHaveBeenCalledTimes(2)
  expect(onResolve).toHaveBeenLastCalledWith(message.conflictId, message.reviewId, 'b', undefined)
})
