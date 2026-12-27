import React, { useState } from 'react'
import { ArrowRight, Box, Cpu, KeyRound, Layers, ShieldCheck, Sparkles, Sun, Moon } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useTheme } from '../contexts/ThemeContext'
import { trackEvent } from '../lib/analytics'
import { Logo } from './Logo'

export function AuthScreen() {
  const { login, register, quickDemoEnter, runtimeMode } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const [mode, setMode] = useState<'register' | 'login'>('register')
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      if (mode === 'login') {
        await login(identifier, password)
      } else {
        await register(email, username, displayName || username, password)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen w-full bg-lab-grid flex flex-col lg:flex-row relative overflow-hidden">
      {/* Ambient radial precision glow */}
      <div
        className="pointer-events-none fixed -top-40 -left-40 w-[560px] h-[560px] rounded-full opacity-25 blur-3xl"
        style={{ background: 'radial-gradient(circle, rgba(56,189,248,0.45), transparent 68%)' }}
      />
      <div
        className="pointer-events-none fixed -bottom-48 right-1/4 w-[520px] h-[520px] rounded-full opacity-20 blur-3xl"
        style={{ background: 'radial-gradient(circle, rgba(129,140,248,0.45), transparent 70%)' }}
      />

      {/* Top right theme switcher */}
      <button
        onClick={toggleTheme}
        className="fixed top-5 right-5 z-20 btn-ghost rounded-lg px-3 py-2 text-xs font-medium flex items-center gap-2 cursor-pointer"
        title="切换深色 / 浅色实验室主题"
      >
        {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-indigo-500" />}
        <span>{theme === 'dark' ? '浅色视图' : '深色实验室'}</span>
      </button>

      {/* Left Showcase Panel */}
      <div className="lg:w-[58%] px-8 py-12 lg:px-16 lg:py-16 flex flex-col justify-between relative z-10">
        <div className="flex items-center gap-3">
          <Logo size={36} />
          <div>
            <div className="font-display font-semibold tracking-tight text-base flex items-center gap-2">
              AI-Hardware-Studio
              <span className="font-mono-tech text-[10px] px-2 py-0.5 rounded-full border border-sky-500/30 bg-sky-500/10 text-sky-400">
                v1.0.0
              </span>
            </div>
            <div className="text-xs text-[var(--text-muted)]">全栈硬件研发云工作台 · Single Source of Truth</div>
          </div>
        </div>

        <div className="my-12 max-w-2xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] mb-6">
            <Sparkles className="w-3.5 h-3.5 text-sky-400" />
            <span>
              {runtimeMode === 'browser'
                ? 'GitHub Pages 公网直达版 · 双标杆 3D/2D/BOM + 浏览器直连 OpenRouter/API'
                : '全栈算力模式 · 统一调度 AI-EDA · AI-MCAD · AI-FW 三大实证引擎'}
            </span>
          </div>

          <h1 className="font-display text-3xl lg:text-5xl font-semibold tracking-tight leading-[1.12] mb-5">
            从声明式电路到
            <span className="bg-gradient-to-r from-sky-400 via-indigo-400 to-emerald-400 bg-clip-text text-transparent">
              {' '}
              3D 外壳与可烧录固件
            </span>
            ，全链路哈希锁死。
          </h1>

          <p className="text-sm lg:text-base text-[var(--text-secondary)] leading-relaxed mb-9">
            接入你自己的大模型（支持 OpenRouter OAuth 一键登录、OpenAI / Claude / Gemini / DeepSeek API Key 或本机零成本
            Ollama），在一个工作台内驱动真实 PCB 求解器、OpenCASCADE 3+2 轴 CNC/3D/钣金编译与 ARM 真机仿真。
          </p>

          {/* Three-Engine Architectural Pillars */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 mb-8">
            <div className="panel-surface rounded-xl p-4">
              <div className="flex items-center justify-between mb-2">
                <Layers className="w-4 h-4 text-amber-400" />
                <span className="font-mono-tech text-[10px] text-amber-400/90">AI-EDA v1.0</span>
              </div>
              <div className="text-sm font-medium mb-1">电子原理图与 PCB</div>
              <div className="text-xs text-[var(--text-muted)] leading-relaxed">
                Rust 确定性布局布线、L4 六项 PDN 审查、137 认证件库与 STEP/GLB
              </div>
            </div>

            <div className="panel-surface rounded-xl p-4">
              <div className="flex items-center justify-between mb-2">
                <Box className="w-4 h-4 text-indigo-400" />
                <span className="font-mono-tech text-[10px] text-indigo-400/90">AI-MCAD v1.0</span>
              </div>
              <div className="text-sm font-medium mb-1">结构外壳与 DFM/DFA</div>
              <div className="text-xs text-[var(--text-muted)] leading-relaxed">
                3D 打印 / 3+2 轴 CNC / 钣金三工艺零干涉 B-Rep、2D 图纸与 WebGL PBR
              </div>
            </div>

            <div className="panel-surface rounded-xl p-4">
              <div className="flex items-center justify-between mb-2">
                <Cpu className="w-4 h-4 text-emerald-400" />
                <span className="font-mono-tech text-[10px] text-emerald-400/90">AI-FW v1.0</span>
              </div>
              <div className="text-sm font-medium mb-1">合约锁定固件与仿真</div>
              <div className="text-xs text-[var(--text-muted)] leading-relaxed">
                零幻觉引脚审计、ARM/ARM64 交叉编译、Zephyr / DTB 与 QEMU 真机 SIL
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              三向 SHA-256 同源实时校验
            </span>
            <span className="inline-flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-sky-400" />
              API Key 后端 Fernet 加密存储
            </span>
          </div>
        </div>

        <div className="font-mono-tech text-[11px] text-[var(--text-muted)] flex flex-wrap gap-4">
          <span>STATUS: REVIEW_ONLY · MEASURED: FALSE</span>
          <span>·</span>
          <span>MIT ECOSYSTEM + OPTIONAL ATLAS</span>
        </div>
      </div>

      {/* Right Auth Card */}
      <div className="lg:w-[42%] flex items-center justify-center p-6 lg:p-12 relative z-10">
        <div className="w-full max-w-md panel-glass rounded-2xl p-7 lg:p-8 shadow-2xl">
          <div className="flex gap-1 p-1 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('register')
                setError('')
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-lg transition cursor-pointer ${
                mode === 'register'
                  ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-sm border border-[var(--border-hairline)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              创建工程师账号
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login')
                setError('')
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-lg transition cursor-pointer ${
                mode === 'login'
                  ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-sm border border-[var(--border-hairline)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              已有账号登录
            </button>
          </div>

          <h2 className="font-display text-xl font-semibold mb-1.5">
            {mode === 'register' ? '开启你的全栈硬件工作区' : '欢迎回到硬件实验室'}
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mb-6">
            {mode === 'register'
              ? '注册后自动预置 STM32G431 4L 认证标杆工程，无需配置 API 即可体验 3D 外壳、图纸与流水线。'
              : '登录以管理你的硬件项目、加密模型凭证与跨仓执行历史。'}
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' ? (
              <>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1.5">工作邮箱</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="engineer@hardware.lab"
                    className="w-full input-precision px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[var(--text-secondary)] mb-1.5">用户名</label>
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="architect"
                      className="w-full input-precision px-3.5 py-2.5 text-sm font-mono-tech"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[var(--text-secondary)] mb-1.5">显示名称</label>
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="硬件总师"
                      className="w-full input-precision px-3.5 py-2.5 text-sm"
                    />
                  </div>
                </div>
              </>
            ) : (
              <div>
                <label className="block text-xs text-[var(--text-secondary)] mb-1.5">邮箱或用户名</label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="architect 或 engineer@hardware.lab"
                  className="w-full input-precision px-3.5 py-2.5 text-sm"
                />
              </div>
            )}

            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1.5">密码</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="至少 6 位安全密码"
                className="w-full input-precision px-3.5 py-2.5 text-sm"
              />
            </div>

            {error && (
              <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-400">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full btn-primary rounded-xl py-2.5 px-4 text-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>{submitting ? '正在初始化工作区…' : mode === 'register' ? '注册并进入工作台' : '登录工作台'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {runtimeMode === 'browser' && (
            <div className="mt-4 pt-4 border-t border-[var(--border-hairline)] space-y-2">
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  trackEvent('click', 'btn:quick_demo_enter')
                  setSubmitting(true)
                  try {
                    await quickDemoEnter()
                  } finally {
                    setSubmitting(false)
                  }
                }}
                className="w-full btn-ghost rounded-xl py-2.5 px-4 text-xs font-medium flex items-center justify-center gap-2 cursor-pointer hover:border-sky-500/40"
              >
                <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                <span>免注册 · 一键体验双标杆公开工作台（STM32 4L + RPi5 8L）</span>
              </button>
              <p className="text-[11px] text-center text-[var(--text-muted)]">
                公网版所有配置与 API Key 仅保存在你的浏览器本地；如需本机/云端编译可在工作台内连接算力后端。
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
