import { useState } from 'react';
import { callAccountsApi } from '../../auth/accountsApi';
import { useSubmitLock } from '../hooks/useSubmitLock';
import { normalizeUsername, validatePassword, validateUsername } from '../../../domain/accountIdentity';

interface FirstSetupFormProps {
  onCancel: () => void;
  /** Recibe el usuario creado para dejarlo escrito en el login. */
  onCreated: (username: string) => void;
}

const inputClass =
  'w-full rounded-lg border border-line bg-white min-h-11 px-3 py-2.5 text-sm text-ink outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/30';

/**
 * Solo aparece cuando todavía no existe ningún Administrador con acceso.
 * Pide la clave inicial (CORMA_CLAVE_INICIAL en Vercel) para que nadie más
 * pueda adueñarse del sistema recién instalado.
 */
export const FirstSetupForm = ({ onCancel, onCreated }: FirstSetupFormProps) => {
  const [clave, setClave] = useState('');
  const [nombre, setNombre] = useState('');
  const [usuario, setUsuario] = useState('');
  const [contrasena, setContrasena] = useState('');
  const [error, setError] = useState('');
  const { isSubmitting, runLocked } = useSubmitLock();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const cleanUser = normalizeUsername(usuario);
    const problem = validateUsername(cleanUser) ?? validatePassword(contrasena);
    if (problem) {
      setError(problem);
      return;
    }
    void runLocked(async () => {
      try {
        await callAccountsApi({ accion: 'primer-admin', clave, nombre: nombre.trim(), usuario: cleanUser, contrasena });
        onCreated(cleanUser);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo crear el Administrador.');
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-extrabold text-ink">Crear primer Administrador</h2>
        <p className="mt-1 text-xs text-muted">
          Usa la clave inicial configurada en Vercel. Después, este Administrador da de alta a todos los demás desde Control.
        </p>
      </div>
      <label className="text-xs font-bold text-ink">
        Clave inicial
        <input type="password" required value={clave} onChange={e => setClave(e.target.value)} autoComplete="off" className={`${inputClass} mt-1`} />
      </label>
      <label className="text-xs font-bold text-ink">
        Nombre completo
        <input type="text" required value={nombre} onChange={e => setNombre(e.target.value)} placeholder="Ej. Ing. Miguel Cortés" className={`${inputClass} mt-1`} />
      </label>
      <label className="text-xs font-bold text-ink">
        Usuario
        <input
          type="text"
          required
          value={usuario}
          onChange={e => setUsuario(e.target.value)}
          placeholder="Ej. mcortes"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={`${inputClass} mt-1`}
        />
      </label>
      <label className="text-xs font-bold text-ink">
        Contraseña (mínimo 6 caracteres)
        <input type="password" required value={contrasena} onChange={e => setContrasena(e.target.value)} autoComplete="new-password" className={`${inputClass} mt-1`} />
      </label>
      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">
          {error}
        </div>
      )}
      <div className="flex gap-2 pt-1">
        <button type="button" onClick={onCancel} className="min-h-11 flex-1 cursor-pointer rounded-lg bg-white text-sm font-bold text-ink border border-line hover:bg-soft">
          Cancelar
        </button>
        <button
          type="submit"
          disabled={isSubmitting}
          className="min-h-11 flex-1 cursor-pointer rounded-lg bg-orange-600 text-sm font-bold text-white hover:bg-orange-700 disabled:cursor-wait disabled:opacity-80"
        >
          {isSubmitting ? 'Creando…' : 'Crear Administrador'}
        </button>
      </div>
    </form>
  );
};
