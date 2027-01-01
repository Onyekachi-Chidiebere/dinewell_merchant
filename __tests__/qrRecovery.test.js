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
