// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ThemeSegmentedSelect } from './ThemeSegmentedSelect'

afterEach(cleanup)

describe('ThemeSegmentedSelect', () => {
  it('renders three native radios and reports a real change once', async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()
    render(<ThemeSegmentedSelect value="light" onValueChange={onValueChange} />)

    expect(screen.getByRole('radiogroup', { name: '主题' })).toBeTruthy()
    expect((screen.getByRole('radio', { name: '跟随系统' }) as HTMLInputElement).checked).toBe(false)
    expect((screen.getByRole('radio', { name: '浅色' }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole('radio', { name: '黑色' }) as HTMLInputElement).checked).toBe(false)

    await user.click(screen.getByRole('radio', { name: '黑色' }))
    expect(onValueChange).toHaveBeenCalledTimes(1)
    expect(onValueChange).toHaveBeenCalledWith('dark')

    await user.click(screen.getByRole('radio', { name: '浅色' }))
    expect(onValueChange).toHaveBeenCalledTimes(1)
  })

  it('keeps every choice visible but not changeable when disabled', async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()
    render(<ThemeSegmentedSelect value="system" disabled onValueChange={onValueChange} />)

    for (const name of ['跟随系统', '浅色', '黑色']) {
      expect((screen.getByRole('radio', { name }) as HTMLInputElement).disabled).toBe(true)
    }
    await user.click(screen.getByRole('radio', { name: '黑色' }))
    expect(onValueChange).not.toHaveBeenCalled()
  })
})
