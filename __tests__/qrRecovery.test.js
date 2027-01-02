import React from 'react';
import { Alert } from 'react-native';
import { act, create } from 'react-test-renderer';
import { EventEmitter } from 'events';
import api from '../src/api/axios';
import QrCode from '../src/screens/QrCode';

const mockSocket = new EventEmitter();
jest.mock('../src/context/AppContext', () => ({
  useAppContext: () => ({ socket: mockSocket }),
}));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({}) }));
jest.mock('../src/components/BackButton', () => () => null);
jest.mock('react-native-qrcode-svg', () => () => null);
jest.mock('../src/api/axios', () => ({ get: jest.fn() }));

test('QR screen recovers missed completions and ignores duplicates and other orders', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  api.get.mockResolvedValueOnce({ data: { points: { id: 8, status: 'pending' } } })
    .mockResolvedValueOnce({ data: { points: { id: 8, status: 'completed' } } });
  let screen;
  await act(async () => {
    screen = create(<QrCode route={{ params: { qrCode: 'test', pointsId: 8 } }} />);
  });
  mockSocket.emit('points:completed', { transactionId: 7 });
  expect(alert).not.toHaveBeenCalled();
  await act(async () => { mockSocket.emit('connect'); });
  expect(api.get).toHaveBeenLastCalledWith('/points/8');
  expect(alert).toHaveBeenCalledTimes(1);
  mockSocket.emit('points:completed', { transactionId: 8 });
  expect(alert).toHaveBeenCalledTimes(1);
  act(() => screen.unmount());
  expect(mockSocket.listenerCount('connect')).toBe(0);
  expect(mockSocket.listenerCount('points:completed')).toBe(0);
  alert.mockRestore();
});

test.each(['Issue', 'Redeem'])('%s QR uses matching copy and handles a live scan once', async type => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  api.get.mockResolvedValue({ data: { points: { id: 8, status: 'pending' } } });
  let screen;
  await act(async () => {
    screen = create(<QrCode route={{ params: { type, qrCode: 'test', pointsId: 8 } }} />);
  });
  const copy = JSON.stringify(screen.toJSON());
  expect(copy).toContain(type);
  expect(copy).toContain(type === 'Issue' ? 'issued' : 'redeemed');
  mockSocket.emit('points:completed', { transactionId: '8' });
  mockSocket.emit('points:completed', { transactionId: 8 });
  expect(alert).toHaveBeenCalledTimes(1);
  act(() => screen.unmount());
  alert.mockRestore();
});

test('a missed scan is recovered without reconnecting and checks stop on completion', async () => {
  jest.useFakeTimers();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  api.get.mockClear().mockResolvedValueOnce({ data: { points: { id: 8, status: 'pending' } } })
    .mockResolvedValueOnce({ data: { points: { id: 8, status: 'completed' } } });
  let screen;
  try {
    await act(async () => {
      screen = create(<QrCode route={{ params: { qrCode: 'test', pointsId: 8 } }} />);
    });
    await act(async () => { jest.advanceTimersByTime(5000); });
    expect(alert).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(10000);
    expect(api.get).toHaveBeenCalledTimes(2);
  } finally {
    act(() => screen.unmount());
    alert.mockRestore();
    jest.useRealTimers();
  }
});
