import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';

const serviceFor = key => 'ca.dinewell.private.' + key;

async function setItem(key, value) {
  const saved = await Keychain.setGenericPassword('profile', value, {
    service: serviceFor(key),
    accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  if (!saved) {throw new Error('Unable to save private data');}
  await AsyncStorage.removeItem(key);
}

async function getItem(key) {
  const stored = await Keychain.getGenericPassword({ service: serviceFor(key) });
  if (stored) {return stored.password;}
  const legacy = await AsyncStorage.getItem(key);
  if (legacy !== null) {await setItem(key, legacy);}
  return legacy;
}

async function removeItem(key) {
  await Promise.all([
    AsyncStorage.removeItem(key),
    Keychain.resetGenericPassword({ service: serviceFor(key) }),
  ]);
}

export default { getItem, setItem, removeItem };
