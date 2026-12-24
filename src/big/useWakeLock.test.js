import { vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useWakeLock } from './useWakeLock';

afterEach(() => { delete navigator.wakeLock; });

test('takes a screen lock, takes it again when visible, and releases it on leave', async () => {
  const release = vi.fn(() => Promise.resolve());
  const request = vi.fn(() => Promise.resolve({ release }));
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });

  const { unmount } = renderHook(() => useWakeLock());
  await waitFor(() => expect(request).toHaveBeenCalledWith('screen'));
  document.dispatchEvent(new Event('visibilitychange'));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  unmount();

  expect(release).toHaveBeenCalled();
});

test('does nothing where the browser has no wake lock', () => {
  expect(() => renderHook(() => useWakeLock()).unmount()).not.toThrow();
});

test('a refused lock is only a warning', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: { request: () => Promise.reject(new Error('denied')) },
  });
  renderHook(() => useWakeLock());
  await waitFor(() => expect(warn).toHaveBeenCalled());
  warn.mockRestore();
});
