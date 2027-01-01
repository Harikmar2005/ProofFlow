import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

const STORAGE_KEY = 'proofflow-theme';

function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || !window.matchMedia) return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function readStoredMode(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {
    // ignore storage access issues
  }
  return 'light';
}

function applyThemeToDom(resolved: ResolvedTheme) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('dark', resolved === 'dark');
  root.style.colorScheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', resolved === 'dark' ? '#09090B' : '#F8FAFC');
  }
}

interface ThemeContextValue {
  mode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setMode: (next: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'light',
  resolvedTheme: 'light',
  setMode: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(readStoredMode);
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(getSystemTheme);

  const resolvedTheme: ResolvedTheme = mode === 'system' ? systemTheme : mode;

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => {
      setSystemTheme(event.matches ? 'dark' : 'light');
    };
    setSystemTheme(mq.matches ? 'dark' : 'light');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    applyThemeToDom(resolvedTheme);
  }, [resolvedTheme]);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage write failures
    }
  }, []);

  const value = useMemo(
    () => ({ mode, resolvedTheme, setMode }),
    [mode, resolvedTheme, setMode]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}

export function useChartTheme() {
  const { resolvedTheme } = useTheme();
  return useMemo(() => {
    if (resolvedTheme === 'dark') {
      return {
        isDark: true,
        grid: '#27272A',
        axis: '#71717A',
        axisLine: '#27272A',
        tooltipBg: '#18181B',
        tooltipBorder: '#27272A',
        tooltipText: '#FAFAFA',
        tooltipSubtext: '#A1A1AA',
        primary: '#6366F1',
        verified: '#22C55E',
        failed: '#EF4444',
        warning: '#F59E0B',
        running: '#3B82F6',
        muted: '#52525B',
        cardBg: '#111115',
        canvasBg: '#09090B',
        canvasDot: '#27272A',
        minimapMask: 'rgba(9, 9, 11, 0.72)',
        edgeDefault: '#52525B',
        edgeAccent: '#6366F1',
        edgeLabelBg: '#18181B',
        edgeLabelText: '#D4D4D8',
        nodeText: '#FAFAFA',
        nodeSubtext: '#A1A1AA',
      };
    }
    return {
      isDark: false,
      grid: '#E2E8F0',
      axis: '#64748B',
      axisLine: '#E2E8F0',
      tooltipBg: '#FFFFFF',
      tooltipBorder: '#E2E8F0',
      tooltipText: '#0F172A',
      tooltipSubtext: '#475569',
      primary: '#4F46E5',
      verified: '#16A34A',
      failed: '#DC2626',
      warning: '#D97706',
      running: '#2563EB',
      muted: '#94A3B8',
      cardBg: '#FFFFFF',
      canvasBg: '#F8FAFC',
      canvasDot: '#CBD5E1',
      minimapMask: 'rgba(248, 250, 252, 0.76)',
      edgeDefault: '#94A3B8',
      edgeAccent: '#4F46E5',
      edgeLabelBg: '#FFFFFF',
      edgeLabelText: '#334155',
      nodeText: '#0F172A',
      nodeSubtext: '#475569',
    };
  }, [resolvedTheme]);
}
