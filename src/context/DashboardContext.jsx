import { useCallback, useEffect, useState } from 'react';
import {
  apiRequest,
  getAuthToken,
  registerUnauthorizedHandler,
  setAuthToken,
} from '../api/client';
import { DEPARTMENT_CATALOG } from '../data/navigationData';
import { DashboardContext } from './dashboardContextObj';

export function DashboardProvider({ children }) {
  const [dateRange, setDateRange] = useState('all');
  const [customDates, setCustomDates] = useState({ startDate: '', endDate: '' });
  const [departments, setDepartments] = useState(
    DEPARTMENT_CATALOG.map((d) => ({ ...d, enabled: true })),
  );
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authInitialized, setAuthInitialized] = useState(true);
  const [systemEnv, setSystemEnv] = useState('test');
  const [backendError, setBackendError] = useState('');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const logout = useCallback(() => {
    setAuthToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    registerUnauthorizedHandler(logout);
  }, [logout]);

  const loadDepartments = useCallback(async () => {
    const res = await apiRequest('/api/departments');
    if (Array.isArray(res.departments)) {
      setDepartments(res.departments);
    }
  }, []);

  const bootstrapAuth = useCallback(async () => {
    setAuthLoading(true);
    setBackendError('');
    try {
      const status = await apiRequest('/api/auth/status', { skipAuthReset: true });
      setAuthInitialized(Boolean(status.initialized));
      setSystemEnv(status.appEnv || 'test');

      const token = getAuthToken();
      if (token && status.initialized) {
        const me = await apiRequest('/api/auth/me', { skipAuthReset: true });
        setUser(me.user);
        setSystemEnv(me.appEnv || status.appEnv || 'test');
        await loadDepartments();
      } else {
        setAuthToken(null);
        setUser(null);
      }
    } catch (err) {
      if (err.status === 401) {
        setAuthToken(null);
        setUser(null);
      } else {
        setBackendError(
          err.message || 'Unable to connect to the backend API server.',
        );
      }
    } finally {
      setAuthLoading(false);
    }
  }, [loadDepartments]);

  useEffect(() => {
    bootstrapAuth();
  }, [bootstrapAuth]);

  const login = async (email, password) => {
    const data = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
      skipAuthReset: true,
    });
    setAuthToken(data.token);
    setUser(data.user);
    setSystemEnv(data.appEnv || 'test');
    setAuthInitialized(true);
    await loadDepartments();
    return data.user;
  };

  const setupAdmin = async (name, email, password) => {
    const data = await apiRequest('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
      skipAuthReset: true,
    });
    setAuthToken(data.token);
    setUser(data.user);
    setSystemEnv(data.appEnv || 'test');
    setAuthInitialized(true);
    await loadDepartments();
    return data.user;
  };

  return (
    <DashboardContext.Provider
      value={{
        dateRange,
        setDateRange,
        customDates,
        setCustomDates,
        departments,
        setDepartments,
        loadDepartments,
        user,
        setUser,
        login,
        setupAdmin,
        logout,
        authLoading,
        authInitialized,
        backendError,
        bootstrapAuth,
        systemEnv,
        setSystemEnv,
        isSidebarCollapsed,
        setIsSidebarCollapsed,
        isMobileMenuOpen,
        setIsMobileMenuOpen,
      }}
    >
      {children}
    </DashboardContext.Provider>
  );
}
