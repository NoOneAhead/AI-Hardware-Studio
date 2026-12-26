import React, { createContext, useContext, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { detectRuntimeMode, type RuntimeMode } from '../lib/runtime'
import type { User } from '../lib/types'

interface AuthCtx {
  user: User | null
  loading: boolean
  runtimeMode: RuntimeMode
  refresh: () => Promise<void>
  login: (identifier: string, password: string) => Promise<void>
  register: (email: string, username: string, displayName: string, password: string) => Promise<void>
  quickDemoEnter: () => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthCtx>({
  user: null,
  loading: true,
  runtimeMode: 'browser',
  refresh: async () => {},
  login: async () => {},
  register: async () => {},
  quickDemoEnter: async () => {},
  logout: async () => {},
})

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>('browser')

  const refresh = async () => {
    try {
      const m = await detectRuntimeMode()
      setRuntimeMode(m)
      const res = await api.me()
      setUser(res.user)
    } catch {
      setUser(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    refresh()
  }, [])

  const login = async (identifier: string, password: string) => {
    const res = await api.login({ identifier, password })
    setUser(res.user)
  }

  const register = async (email: string, username: string, displayName: string, password: string) => {
    const res = await api.register({ email, username, display_name: displayName, password })
    setUser(res.user)
  }

  const quickDemoEnter = async () => {
    const res = await api.quickDemoEnter()
    setUser(res.user)
  }

  const logout = async () => {
    await api.logout()
    setUser(null)
  }

  return (
    <AuthContext.Provider value={{ user, loading, runtimeMode, refresh, login, register, quickDemoEnter, logout }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
