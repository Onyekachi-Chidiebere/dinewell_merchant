import axios from 'axios';
import { BACKEND_URL } from '../theme/constants';
import { clearAuthTokens, getAuthTokens, setAuthTokens } from '../services/tokenStorage';

const instance = axios.create({
  baseURL: BACKEND_URL, // Change to your backend URL
  timeout: 20000,
  headers: {
    'Content-Type': 'application/json',
  },
});

let refreshPromise = null;
let sessionVersion = 0;

// Requests from a previous login must never be replayed as a new user.
export const changeSession = () => {
  sessionVersion++;
  refreshPromise = null;
};
let authExpiredHandler = null;

export const setAuthExpiredHandler = (handler) => {
  authExpiredHandler = handler;
};

export const getAccessToken = async () => (await getAuthTokens())?.accessToken || null;

instance.interceptors.request.use(
  async (config) => {
    config.sessionVersion ??= sessionVersion;
    if (config.sessionVersion !== sessionVersion) {throw new Error('Session changed');}
    const accessToken = await getAccessToken();
    if (accessToken && !config.skipAuth) {
      config.headers.Authorization = `Bearer ${accessToken}`;
    }
    // For FormData, remove the default JSON Content-Type header
    // React Native/axios will automatically set multipart/form-data with boundary
    if (config.data instanceof FormData) {
      delete config.headers['Content-Type'];
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

const rotateSession = async () => {
  const tokens = await getAuthTokens();
  if (!tokens?.refreshToken) {throw new Error('No refresh token');}
  const response = await axios.post(
    `${BACKEND_URL}/auth/refresh`,
    { refreshToken: tokens.refreshToken },
    { timeout: 20000, headers: { 'Content-Type': 'application/json' } }
  );
  const rotated = {
    accessToken: response.data.accessToken,
    refreshToken: response.data.refreshToken || tokens.refreshToken,
  };
  if (!rotated.accessToken) {throw new Error('Refresh response did not include an access token');}
  if ((await getAuthTokens())?.refreshToken !== tokens.refreshToken) {
    throw new Error('Session changed during refresh');
  }
  await setAuthTokens(rotated);
  return rotated.accessToken;
};

export const refreshSession = () => {
  if (!refreshPromise) {
    const version = sessionVersion;
    refreshPromise = rotateSession().finally(() => {
      if (version === sessionVersion) {refreshPromise = null;}
    });
  }
  return refreshPromise;
};

instance.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    if (error.response?.status !== 401 || !original || original._retry || original.skipAuth) {
      return Promise.reject(error);
    }
    original._retry = true;
    try {
      if (original.sessionVersion !== sessionVersion) {throw new Error('Session changed');}
      const current = await getAccessToken();
      if (!current) {throw new Error('Session ended');}
      const accessToken = original.headers.Authorization === `Bearer ${current}`
        ? await refreshSession()
        : current;
      original.headers.Authorization = `Bearer ${accessToken}`;
      return instance(original);
    } catch (refreshError) {
      if (original.sessionVersion === sessionVersion && refreshError.response?.status === 401) {
        changeSession();
        authExpiredHandler?.();
        await clearAuthTokens();
      }
      return Promise.reject(refreshError);
    }
  }
);

export default instance;
