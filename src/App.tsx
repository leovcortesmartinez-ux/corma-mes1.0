import { useState, useEffect } from 'react';
import { RefreshCw, X } from 'lucide-react';
import cormaLogo from './Images/CORMA_logo2.png';
import { Dashboard } from './infrastructure/ui/pages/Dashboard';
import { FirstSetupForm } from './infrastructure/ui/pages/FirstSetupForm';
import { useSubmitLock } from './infrastructure/ui/hooks/useSubmitLock';
import { useGlobalMotion } from './infrastructure/ui/hooks/useGlobalMotion';
import {
  authErrorMessage,
  forgetRecentUser,
  getRecentUsers,
  getRememberPreference,
  rememberRecentUser,
  saveRememberPreference,
  signInWithUsername,
  signOutUser,
  subscribeToSession,
  type RecentUser,
  type SessionState
} from './infrastructure/auth/session';
import { fetchSetupStatus } from './infrastructure/auth/accountsApi';
import { normalizeUsername } from './domain/accountIdentity';

function App() {
  // Brillo desde el clic en botones y ventanas que crecen desde el botón que las abre
  useGlobalMotion();
  const [session, setSession] = useState<SessionState>({ status: 'checking' });
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(() => getRememberPreference());
  const [errorMsg, setErrorMsg] = useState('');
  const [recentUsers, setRecentUsers] = useState<RecentUser[]>(() => getRecentUsers());
  const [needsSetup, setNeedsSetup] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  const { isSubmitting, runLocked } = useSubmitLock();

  // Sesión de Firebase Auth: se conserva al recargar la página
  useEffect(() => subscribeToSession(state => {
    setSession(state);
    if (state.status === 'signed-in') {
      rememberRecentUser(state.user);
      setRecentUsers(getRecentUsers());
    }
    if (state.status === 'signed-out' && state.notice) setErrorMsg(state.notice);
  }), []);

  // ¿Falta crear el primer Administrador? (solo se pregunta en la pantalla de login)
  useEffect(() => {
    if (session.status !== 'signed-out') return;
    let alive = true;
    fetchSetupStatus().then(status => {
      if (alive) setNeedsSetup(status?.configurado === false);
    });
    return () => { alive = false; };
  }, [session.status]);

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const cleanUser = normalizeUsername(username);
    if (!cleanUser) {
      setErrorMsg('Escribe tu usuario.');
      return;
    }
    if (!password) {
      setErrorMsg('Escribe tu contraseña.');
      return;
    }
    void runLocked(async () => {
      try {
        saveRememberPreference(rememberMe);
        await signInWithUsername(cleanUser, password, rememberMe);
        setPassword('');
      } catch (error) {
        setErrorMsg(authErrorMessage(error));
      }
    });
  };

  const handleLogout = () => {
    setPassword('');
    setUsername('');
    setShowPassword(false);
    setErrorMsg('');
    void signOutUser();
  };

  const pickRecent = (user: RecentUser) => {
    setUsername(user.username);
    setErrorMsg('');
    document.getElementById('login-password')?.focus();
  };

  const removeRecent = (user: RecentUser) => {
    forgetRecentUser(user.username);
    setRecentUsers(getRecentUsers());
  };

  // --- VISTA 0: REVISANDO SESIÓN GUARDADA ---
  if (session.status === 'checking') {
    return (
      <div className="grid min-h-dvh place-items-center bg-canvas font-sans text-ink">
        <div className="flex flex-col items-center gap-4" role="status">
          <img src={cormaLogo} alt="Logo CORMA" className="h-auto w-16 object-contain" />
          <span className="inline-flex items-center gap-2 text-sm font-bold text-muted">
            <RefreshCw className="size-4 animate-spin" strokeWidth={2.2} aria-hidden="true" />
            Verificando sesión…
          </span>
        </div>
      </div>
    );
  }

  // --- VISTA 1: DASHBOARD DE LA APLICACIÓN ---
  if (session.status === 'signed-in') {
    return <Dashboard user={session.user} onLogout={handleLogout} />;
  }

  // --- VISTA 2: PANTALLA DE LOGIN A PANTALLA COMPLETA ---
  return (
    <div className="grid min-h-screen w-full grid-cols-1 bg-canvas font-sans text-ink select-none lg:grid-cols-[1.05fr_1fr]">

      {/* COLUMNA IZQUIERDA: FORMULARIO */}
      <div className="flex flex-col items-center justify-center bg-white px-6 py-10 sm:px-12 lg:px-20">
        <div className="w-full max-w-md">
          {/* Marca visible en tableta y teléfono (el panel derecho se oculta) */}
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <img src={cormaLogo} alt="Logo CORMA" className="h-auto w-12 object-contain" />
            <div className="leading-tight">
              <div className="text-lg font-extrabold">CORMA</div>
              <div className="text-xs font-bold tracking-[0.08em] text-muted">SISTEMA MES</div>
            </div>
          </div>

          <div className="mb-8">
            <h1 className="text-[32px] font-extrabold leading-tight tracking-tight">
              Inicio de sesión
            </h1>
            <p className="mt-2 text-[15px] text-muted">
              Ingresa tus credenciales para acceder a CORMA MES
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-5">
            <div>
              <label htmlFor="login-user" className="mb-2 block text-sm font-bold">
                Usuario
              </label>
              <input
                id="login-user"
                type="text"
                value={username}
                onChange={e => setUsername(e.target.value)}
                placeholder="Ej. jperez"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="min-h-13 w-full rounded-lg border border-line bg-white px-4 py-3 text-base font-semibold text-ink transition placeholder:font-normal placeholder:text-muted/70 focus:border-orange-500 focus:outline-none focus:ring-4 focus:ring-orange-500/15"
              />
              {recentUsers.length > 0 && (
                <div className="mt-3">
                  <div className="mb-1.5 text-xs font-bold text-muted">Entraron en este equipo:</div>
                  <div className="flex flex-wrap gap-2">
                    {recentUsers.map(user => (
                      <span
                        key={user.username}
                        className={`inline-flex items-center rounded-full border transition ${
                          normalizeUsername(username) === user.username
                            ? 'border-orange-500 bg-orange-50 text-orange-800'
                            : 'border-line bg-white text-ink hover:bg-soft'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => pickRecent(user)}
                          className="min-h-11 cursor-pointer rounded-l-full py-1.5 pl-3.5 pr-1.5 text-sm font-bold"
                          title={`Entrar como ${user.username}`}
                        >
                          {user.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeRecent(user)}
                          aria-label={`Quitar a ${user.name} de este equipo`}
                          title="Quitar de este equipo"
                          className="grid min-h-11 w-9 cursor-pointer place-items-center rounded-r-full text-muted hover:text-red-700"
                        >
                          <X className="size-3.5" strokeWidth={2.4} aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div>
              <label htmlFor="login-password" className="mb-2 block text-sm font-bold">
                Contraseña
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Ingresa tu contraseña"
                  autoComplete="current-password"
                  className="min-h-13 w-full rounded-lg border border-line bg-white py-3 pl-4 pr-14 text-base text-ink transition placeholder:text-muted/70 focus:border-orange-500 focus:outline-none focus:ring-4 focus:ring-orange-500/15"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(prev => !prev)}
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  title={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute right-1.5 top-1/2 grid size-11 -translate-y-1/2 cursor-pointer place-items-center rounded-md text-muted transition hover:bg-soft hover:text-ink"
                >
                  {showPassword ? (
                    /* Ojo abierto (contraseña visible) */
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      className="w-5 h-5"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                      />
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
                      />
                    </svg>
                  ) : (
                    /* Ojo cerrado / tachado (contraseña oculta) */
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      className="w-5 h-5"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21"
                      />
                    </svg>
                  )}
                </button>
              </div>
            </div>

            <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg py-1">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={e => setRememberMe(e.target.checked)}
                className="mt-0.5 size-5 shrink-0 cursor-pointer accent-orange-600"
              />
              <span className="text-sm">
                <span className="font-bold">Recordarme en este equipo</span>
                <span className="block text-xs text-muted">
                  No pedirá iniciar sesión cada vez. Desmárcalo en equipos compartidos de planta.
                </span>
              </span>
            </label>

            {errorMsg && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-700">
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="mt-2 inline-flex min-h-13 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-orange-600 py-3.5 text-base font-bold text-white shadow-[0_10px_24px_rgb(238_106_31/0.28)] transition hover:bg-orange-700 active:scale-[0.99] disabled:cursor-wait disabled:opacity-80"
            >
              {isSubmitting && <RefreshCw className="size-4 animate-spin" strokeWidth={2.4} aria-hidden="true" />}
              {isSubmitting ? 'Entrando…' : 'Iniciar sesión'}
            </button>
          </form>

          <p className="mt-4 text-center text-xs font-medium text-muted">
            ¿Olvidaste tu contraseña? Pide a Control que te asigne una nueva.
          </p>

          {needsSetup && (
            <div className="mt-6 rounded-xl border border-orange-200 bg-orange-50 p-4">
              {showSetup ? (
                <FirstSetupForm
                  onCancel={() => setShowSetup(false)}
                  onCreated={createdUsername => {
                    setShowSetup(false);
                    setNeedsSetup(false);
                    setUsername(createdUsername);
                    setErrorMsg('');
                  }}
                />
              ) : (
                <>
                  <p className="text-sm font-bold text-orange-900">Aún no hay ningún Administrador con acceso.</p>
                  <button
                    type="button"
                    onClick={() => setShowSetup(true)}
                    className="mt-2 min-h-11 cursor-pointer text-sm font-extrabold text-orange-700 underline underline-offset-2"
                  >
                    Primera configuración: crear Administrador
                  </button>
                </>
              )}
            </div>
          )}

          <p className="mt-10 text-xs font-medium text-muted lg:hidden">
            Mecanizados Metálicos Industriales CORMA S.A. de C.V.
          </p>
        </div>
      </div>

      {/* COLUMNA DERECHA: PANEL DE MARCA (solo escritorio) */}
      <div className="relative hidden flex-col items-center justify-between overflow-hidden border-l border-line bg-[radial-gradient(700px_460px_at_30%_10%,rgb(238_106_31/0.22),transparent_70%),radial-gradient(600px_420px_at_90%_90%,rgb(139_92_246/0.12),transparent_70%)] bg-canvas px-14 py-12 text-center lg:flex">
        <div className="flex w-full justify-end">
          <span className="rounded-full bg-white/80 px-3 py-1 text-xs font-extrabold tracking-[0.08em] text-orange-700">
            SISTEMA MES
          </span>
        </div>

        <div className="my-10 flex flex-col items-center">
          <div className="mb-8 grid size-48 place-items-center rounded-full bg-white shadow-lg">
            <img src={cormaLogo} alt="Logo CORMA" className="h-auto w-32 object-contain" />
          </div>
          <h2 className="text-3xl font-extrabold tracking-tight">
            Control de planta
          </h2>
          <p className="mt-3 max-w-xs text-[15px] leading-relaxed text-muted">
            Producción, inventario de herramientas, eficiencia de operadores y recursos humanos.
          </p>
        </div>

        <p className="text-xs font-medium text-muted">
          Mecanizados Metálicos Industriales CORMA S.A. de C.V.
        </p>
      </div>

    </div>
  );
}

export default App;