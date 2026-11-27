import { useQuery } from '@tanstack/react-query'
import { createContext, type ReactNode, useContext } from 'react'

import { authLogoutUrl, getAuthState } from './api'
import { buildLoginUrl } from './shareImport'
import type { AuthState } from './types'

interface AuthContextValue {
  auth: AuthState
  authLoading: boolean
  loginError: string | null
  loginPending: boolean
  logoutPending: boolean
  signIn: (returnTo?: string) => void
  signOut: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

interface AuthProviderProps {
  children: ReactNode
}

export function AuthProvider({ children }: AuthProviderProps) {
  const authQuery = useQuery({
    queryFn: getAuthState,
    queryKey: ['auth'],
  })

  return (
    <AuthContext.Provider
      value={{
        auth: authQuery.data ?? { authenticated: false },
        authLoading: authQuery.isLoading,
        loginError: null,
        loginPending: false,
        logoutPending: false,
        signIn: (returnTo = '/') => {
          window.location.href = buildLoginUrl(returnTo) // /login → Authelia redirect
        },
        signOut: () => {
          window.location.href = authLogoutUrl()
        },
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) {
    throw new Error('useAuth must be used within AuthProvider')
  }
  return value
}
