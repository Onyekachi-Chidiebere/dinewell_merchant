import React, { createContext, useContext, useMemo, useState, useEffect, useCallback } from 'react';
import { Button, StyleSheet, Text, View } from 'react-native';
import privateStorage from '../services/privateStorage';
import useLogin from '../customHooks/useLogin';
import { io, Socket } from 'socket.io-client';
import { BACKEND_URL } from '../theme/constants';
import axios, { changeSession, getAccessToken, refreshSession, setAuthExpiredHandler } from '../api/axios';
import { clearAuthTokens, getAuthTokens, setAuthTokens } from '../services/tokenStorage';
import {
  clearLegacyBiometrics,
  isBiometricEnabled,
  removeLoginCredentials,
  saveLoginCredentials,
} from '../services/biometricAuth';
import Toast from 'react-native-toast-message';
import { usePushNotifications } from '../customHooks/usePushNotifications';

function resolveApprovalStatus(userData: any) {
  if (!userData) {return 'pending';}
  if (userData.approvalStatus) {return userData.approvalStatus;}
  if (userData.approval_status === 1) {return 'active';}
  if (userData.approval_status === -1) {return 'disabled';}
  return 'pending';
}
const AppContext = createContext<any>(null);

export const AppProvider = ({ children }: { children: React.ReactNode }) => {
  const { login: loginRequest, loading: loginLoading, error: loginError } = useLogin();
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [user, setUser] = useState<any>(null);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  usePushNotifications(user?.id, 'merchant');

  useEffect(() => {
    const restoreSession = async () => {
      try {
        const [storedUser, tokens] = await Promise.all([
          privateStorage.getItem('dinewell_merchant_user'),
          getAuthTokens(),
        ]);
        if (storedUser && tokens?.accessToken && tokens?.refreshToken) {
          await refreshSession();
          const parsed = JSON.parse(storedUser);
          setUser({ ...parsed, approvalStatus: resolveApprovalStatus(parsed) });
        } else {
          await Promise.all([removeUserFromStorage(), clearAuthTokens()]);
        }
      } catch (error: any) {
        setUser(null);
        if (error?.response?.status === 401 || error instanceof SyntaxError) {
          await Promise.allSettled([removeUserFromStorage(), clearAuthTokens()]);
        } else {
          setRestoreFailed(true);
        }
      } finally {
        setSessionLoading(false);
      }
    };
    clearLegacyBiometrics().catch(() => {});
    restoreSession();
    setAuthExpiredHandler(() => {
      setUser(null);
      Promise.allSettled([removeUserFromStorage(), removeLoginCredentials()]);
    });
    return () => setAuthExpiredHandler(null);
  }, [attempt]);

  const saveUserToStorage = async (userData: any) => {
    try {
      await privateStorage.setItem('dinewell_merchant_user', JSON.stringify(userData));
    } catch {}
  };

  const removeUserFromStorage = () => privateStorage.removeItem('dinewell_merchant_user');

  const login = async (credentials: { email: string; password: string }) => {
    const { profile: data, tokens } = await loginRequest(credentials);
    const normalizedUser = {
      ...data,
      approvalStatus: resolveApprovalStatus(data),
    };
    changeSession();
    try {
      await clearAuthTokens();
      await privateStorage.setItem('dinewell_merchant_user', JSON.stringify(normalizedUser));
      await setAuthTokens(tokens);
    } catch (error) {
      await Promise.allSettled([removeUserFromStorage(), clearAuthTokens()]);
      Toast.show({ type: 'error', text1: 'Could not save your session' });
      throw error;
    }
    setUser(normalizedUser);

    if (normalizedUser.approvalStatus === 'pending') {
      Toast.show({
        type: 'info',
        text1: 'Pending approval',
        text2: 'Your restaurant is under review. We will notify you once verified.',
      });
    }

    if (
      credentials.email &&
      credentials.password &&
      (await isBiometricEnabled())
    ) {
      await saveLoginCredentials(credentials.email.trim(), credentials.password);
    }

    return normalizedUser;
  };

  const refreshApprovalStatus = useCallback(async () => {
    if (!user?.id) {return null;}
    const response = await axios.get('/merchant/me/approval-status');
    const nextStatus = response.data?.approvalStatus || resolveApprovalStatus(response.data);
    const updatedUser = {
      ...user,
      approval_status: response.data?.approval_status ?? user.approval_status,
      approvalStatus: nextStatus,
      restaurant_name: response.data?.restaurant_name ?? user.restaurant_name,
    };
    setUser(updatedUser);
    await saveUserToStorage(updatedUser);
    return updatedUser;
  }, [user]);

  const activeId = resolveApprovalStatus(user) === 'active' ? user?.id : null;
  useEffect(() => {
    if (!activeId) {
      setSocket(null);
      return;
    }

    let cancelled = false;
    let retried = false;
    const connection = io(BACKEND_URL as string, {
      transports: ['websocket', 'polling'],
      tryAllTransports: true,
      auth: callback => {
        getAccessToken().then(token => callback({ token })).catch(() => callback({}));
      },
    });
    connection.on('connect', () => { retried = false; });
    connection.on('connect_error', async error => {
      if (cancelled || retried || error.message !== 'Unauthorized') {return;}
      retried = true;
      try {
        await refreshSession();
        if (!cancelled) {connection.connect();}
      } catch {
        // HTTP session restoration handles expired credentials.
      }
    });
    setSocket(connection);
    return () => {
      cancelled = true;
      connection.disconnect();
      setSocket(null);
    };
  }, [activeId]);

  const logout = async () => {
    try {
      if (user?.id) {
        try {
          const { unregisterDeviceToken } = await import('../services/pushNotifications');
          await unregisterDeviceToken(user.id);
        } catch {}
      }
      const tokens = await getAuthTokens();
      if (tokens?.refreshToken) {
        await axios.post('/auth/logout', { refreshToken: tokens.refreshToken }, { skipAuth: true });
      }
    } catch {
      Toast.show({ type: 'error', text1: 'Could not revoke the remote session' });
    } finally {
      changeSession();
      setUser(null);
      socket?.disconnect();
      setSocket(null);
      const results = await Promise.allSettled([
        removeUserFromStorage(), clearAuthTokens(), removeLoginCredentials(),
      ]);
      if (results.some(result => result.status === 'rejected')) {
        Toast.show({ type: 'error', text1: 'Could not clear all saved login data' });
      }
    }
  };

  const updateUser = (userData: any) => {
    if (user) {
      const updatedUser = { ...user, ...userData };
      setUser(updatedUser);
      saveUserToStorage(updatedUser);
    }
  };

  const value = useMemo(
    () => ({
      user,
      sessionLoading,
      login,
      logout,
      loginLoading,
      loginError,
      socket,
      updateUser,
      refreshApprovalStatus,
      isRestaurantApproved: resolveApprovalStatus(user) === 'active',
      isRestaurantPending: resolveApprovalStatus(user) === 'pending',
    }),
    [user, sessionLoading, loginLoading, loginError, socket, refreshApprovalStatus]
  );

  if (restoreFailed) {
    return (
      <View style={styles.retry}>
        <Text>We couldn't restore your session.</Text>
        <Button title="Try again" onPress={() => {
          setSessionLoading(true);
          setRestoreFailed(false);
          setAttempt(previous => previous + 1);
        }} />
        <Button title="Sign out" onPress={async () => {
          await logout();
          setRestoreFailed(false);
        }} />
      </View>
    );
  }

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export const useAppContext = () => {
  const ctx = useContext(AppContext);
  if (!ctx) {throw new Error('useAppContext must be used within AppProvider');}
  return ctx;
};

const styles = StyleSheet.create({
  retry: { flex: 1, justifyContent: 'center', alignItems: 'center' },
});
