import { useAuth } from '../auth/useAuth'
import { Button, Card, Notice } from '../ui'
import s from './pages.module.css'

export function SignIn() {
  const { state, signIn } = useAuth()
  return (
    <div className={s.center}>
      <Card className={s.signIn}>
        <h1>Gym scheduler</h1>
        {state.status === 'unavailable' ? (
          <Notice tone="info">{state.reason}</Notice>
        ) : (
          <>
            <p>Sign in to plan and share the roster.</p>
            <Button onClick={signIn}>Sign in</Button>
          </>
        )}
      </Card>
    </div>
  )
}
