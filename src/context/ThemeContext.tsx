import React, { createContext, useContext, ReactNode } from 'react';
import { lightTheme, type Theme } from '../config/theme';

interface ThemeContextType {
  theme: Theme;
}

const ThemeContext = createContext<ThemeContextType>({
  theme: lightTheme,
});

const THEME_CONTEXT_VALUE = { theme: lightTheme };

export function ThemeProvider({ children }: { children: ReactNode }) {
  return (
    <ThemeContext.Provider value={THEME_CONTEXT_VALUE}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
