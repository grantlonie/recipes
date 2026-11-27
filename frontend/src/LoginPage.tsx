import { useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'

import { useAuth } from './AuthContext'
import { Button } from './components/Button'
import { getSafeReturnTo } from './shareImport'
import { cardClassName } from './themeClasses'

const AUTH_PORTAL_URL =
  import.meta.env.VITE_AUTH_PORTAL_URL ?? 'https://auth.grantlonie.com'

function autheliaLoginUrl(returnTo: string): string {
  const target =
    typeof window !== 'undefined' && returnTo.startsWith('/')
      ? `${window.location.origin}${returnTo}`
      : `https://recipes.grantlonie.com${returnTo.startsWith('/') ? returnTo : `/${returnTo}`}`
  return `${AUTH_PORTAL_URL}/?rd=${encodeURIComponent(target)}`
}

export function LoginPage() {
  const { auth } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const returnTo = getSafeReturnTo(searchParams.get('returnTo')) ?? '/recipes/new'

  useEffect(() => {
    if (auth.authenticated) return
    window.location.href = autheliaLoginUrl(returnTo)
  }, [auth.authenticated, returnTo])

  if (auth.authenticated) {
    return (
      <section className={`mx-auto max-w-md ${cardClassName}`}>
        <h1 className="text-2xl font-bold text-stone-900 dark:text-stone-100">Signed in</h1>
        <p className="mt-2 text-stone-600 dark:text-stone-400">You can create and edit recipes.</p>
        <Button className="mt-6" onClick={() => navigate(returnTo)}>
          Continue
        </Button>
      </section>
    )
  }

  return (
    <section className={`mx-auto max-w-md ${cardClassName}`}>
      <h1 className="text-2xl font-bold text-stone-900 dark:text-stone-100">Editor login</h1>
      <p className="mt-2 text-stone-600 dark:text-stone-400">Redirecting to Authelia…</p>
    </section>
  )
}
