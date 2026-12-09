/**
 * 轻量历史路由（替代 vue-router 的完整运行时）。
 *
 * 本应用只有「运营概览 /」和「/:moduleKey 工作台」两类路由，侧边导航是一组真实
 * <a href> 链接。为满足生产版控制点记首屏脚本传输预算，路由状态用一个 reactive
 * 对象 + History API + 事件委托实现，约 0.5KB（gzip），行为与原 vue-router 用法一致：
 *  - 直接打开 /control（或刷新）按 pathname 解析模块；
 *  - 点击带 data-route-link 的侧边链接走 pushState 无刷新切换；
 *  - 浏览器前进/后退由 popstate 同步；
 *  - 未带 data-route-link 的链接（如 /desk.html）保持整页跳转。
 */
import { reactive } from 'vue'

export interface RouteState {
  path: string
  moduleKey: string
}

function moduleKeyFromPath(pathname: string): string {
  if (!pathname || pathname === '/') return ''
  return pathname.replace(/^\/+/, '').split('/')[0] ?? ''
}

function currentPath(): string {
  if (typeof window === 'undefined') return '/'
  return window.location.pathname || '/'
}

export const routeState = reactive<RouteState>({
  path: currentPath(),
  moduleKey: moduleKeyFromPath(currentPath()),
})

export function isActivePath(itemPath: string): boolean {
  if (itemPath === '/') return routeState.path === '/'
  return routeState.path === itemPath || routeState.path.startsWith(`${itemPath}/`)
}

export function navigate(path: string): void {
  if (path === routeState.path) return
  window.history.pushState({ path }, '', path)
  syncFromLocation()
}

function syncFromLocation(): void {
  routeState.path = currentPath()
  routeState.moduleKey = moduleKeyFromPath(routeState.path)
}

let started = false

export function startRouter(): void {
  if (started || typeof window === 'undefined') return
  started = true
  window.addEventListener('popstate', syncFromLocation)
  document.addEventListener('click', (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const target = event.target as HTMLElement | null
    const anchor = target?.closest?.('a[data-route-link]') as HTMLAnchorElement | null
    if (!anchor) return
    const href = anchor.getAttribute('href') || ''
    if (!href.startsWith('/') || href.startsWith('//')) return
    event.preventDefault()
    navigate(href)
  })
  syncFromLocation()
}
