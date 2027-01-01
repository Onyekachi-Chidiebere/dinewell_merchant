import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';
import storage from '../src/services/privateStorage';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(), removeItem: jest.fn(),
}));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device' },
  getGenericPassword: jest.fn(), setGenericPassword: jest.fn(),
}));

beforeEach(() => jest.clearAllMocks());

test('moves a legacy profile to device storage before deleting it', async () => {
  AsyncStorage.getItem.mockResolvedValue('profile-data');
  Keychain.setGenericPassword.mockResolvedValue(true);
  await expect(storage.getItem('user')).resolves.toBe('profile-data');
  expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
    'profile', 'profile-data', { service: 'ca.dinewell.private.user', accessible: 'device' },
  );
  expect(AsyncStorage.removeItem).toHaveBeenCalledWith('user');
});

test('preserves the original if secure storage fails', async () => {
  AsyncStorage.getItem.mockResolvedValue('profile-data');
  Keychain.setGenericPassword.mockResolvedValue(false);
  await expect(storage.getItem('user')).rejects.toThrow();
  expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
});
