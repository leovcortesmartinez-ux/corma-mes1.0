import { useState, useEffect } from 'react';
import { User } from './domain/entities/User';
import { LoginUseCase } from './application/use-cases/LoginUseCase';
import cormaLogo from './Images/CORMA_logo2.png';
import { FirestoreUserRepository } from './adapters/repositories/FirestoreUserRepository';
import { Dashboard } from './infrastructure/ui/pages/Dashboard';

const userRepository = new FirestoreUserRepository();
const loginUseCase = new LoginUseCase(userRepository);

function App() {
  const [userOptions, setUserOptions] = useState<string[]>(["Cargando usuarios..."]);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [selectedName, setSelectedName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const fetchUsers = async () => {
      try {
        const users = await userRepository.getAll();
        const names = users.map(u => u.name);
        setUserOptions(["Selecciona un usuario...", ...names]);
      } catch (error) {
        console.error("Error al conectar con Firebase:", error);
        setUserOptions(["Error al cargar usuarios"]);
      }
    };
    fetchUsers();
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!selectedName || selectedName === "Selecciona un usuario...") {
      setErrorMsg('Por favor selecciona un usuario.');
      return;
    }
    try {
      const user = await loginUseCase.execute({ name: selectedName, password });
      setCurrentUser(user);
    } catch (error: any) {
      setErrorMsg(error.message);
    }
  };

  const handleLogout = () => {
    setCurrentUser(null);
    setPassword('');
    setSelectedName('');
    setShowPassword(false);
  };

  // --- VISTA 1: DASHBOARD DE LA APLICACIÓN ---
  if (currentUser) {
    return <Dashboard user={currentUser} onLogout={handleLogout} />;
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
              <select
                id="login-user"
                value={selectedName}
                onChange={e => setSelectedName(e.target.value)}
                className="min-h-13 w-full cursor-pointer rounded-lg border border-line bg-white px-4 py-3 text-base font-semibold text-ink transition focus:border-orange-500 focus:outline-none focus:ring-4 focus:ring-orange-500/15"
              >
                {userOptions.map((name, index) => (
                  <option key={index} value={name}>
                    {name}
                  </option>
                ))}
              </select>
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

            {errorMsg && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-700">
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              className="mt-2 min-h-13 w-full cursor-pointer rounded-lg bg-orange-600 py-3.5 text-base font-bold text-white shadow-[0_10px_24px_rgb(238_106_31/0.28)] transition hover:bg-orange-700 active:scale-[0.99]"
            >
              Iniciar sesión
            </button>
          </form>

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