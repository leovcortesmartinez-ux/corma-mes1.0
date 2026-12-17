import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Mail, Pencil, Phone, Plus, RefreshCw, Search, Trash2, UsersRound } from 'lucide-react';
import { FirestoreClientRepository } from '../../../adapters/repositories/FirestoreClientRepository';
import { CLIENT_NAME_MAX_LENGTH, type Client } from '../../../domain/entities/Client';
import { describeFirestoreError } from '../../services/firestoreErrors';
import { logSystemEvent } from '../../services/systemLogger';
import { ModalCloseButton } from './ModalCloseButton';
import { EmptyState } from './EmptyState';

const repository = new FirestoreClientRepository();

const normalize = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const sortByName = (list: Client[]) =>
  [...list].sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));

const inputClass =
  'w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2 text-sm focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 focus:outline-none transition';

interface ClientsManagerProps {
  onClose: () => void;
  /** Dar de alta y editar (Administrador; renombrar borra el documento viejo y eso solo lo permite su rol) */
  canEdit: boolean;
  /** Borrar (solo Administrador, igual que las reglas de Firestore) */
  canDelete: boolean;
  userName: string;
  /** Avisa a quien abrió la ventana que el catálogo cambió */
  onChanged?: (clients: Client[]) => void;
}

type Draft = { name: string; phone: string; email: string };
const EMPTY: Draft = { name: '', phone: '', email: '' };

/**
 * Ventana "Clientes guardados": buscar, dar de alta, editar y borrar clientes
 * del catálogo. Las órdenes ya creadas no cambian (guardan su propia copia
 * del nombre y del contacto).
 */
export const ClientsManager = ({ onClose, canEdit, canDelete, userName, onChanged }: ClientsManagerProps) => {
  const [clients, setClients] = useState<Client[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null);
  const [search, setSearch] = useState('');
  // 'new' = formulario de alta; id = cliente en edición
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const apply = (next: Client[]) => {
    const sorted = sortByName(next);
    setClients(sorted);
    onChanged?.(sorted);
  };

  const load = async () => {
    setIsLoading(true);
    setError(null);
    try {
      apply(await repository.getAll());
    } catch (err) {
      setError(describeFirestoreError(err));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = useMemo(() => {
    const q = normalize(search.trim());
    if (!q) return clients;
    return clients.filter(c => normalize(`${c.name} ${c.phone} ${c.email}`).includes(q));
  }, [clients, search]);

  const say = (text: string, ok: boolean) => {
    setNotice({ text, ok });
    window.setTimeout(() => setNotice(n => (n?.text === text ? null : n)), 3500);
  };

  const startNew = () => {
    setEditing('new');
    setDraft({ ...EMPTY, name: search.trim() });
    setConfirmDeleteId(null);
  };

  const startEdit = (c: Client) => {
    setEditing(c.id);
    setDraft({ name: c.name, phone: c.phone, email: c.email });
    setConfirmDeleteId(null);
  };

  const cancelEdit = () => {
    setEditing(null);
    setDraft(EMPTY);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (isSaving || !editing) return;
    if (!draft.phone.trim() && !draft.email.trim()) {
      say('Escribe al menos un teléfono o un correo.', false);
      return;
    }
    setIsSaving(true);
    try {
      if (editing === 'new') {
        const created = await repository.create(draft);
        apply([...clients, created]);
        await logSystemEvent('KANBAN', 'NUEVO CLIENTE', userName, `dio de alta al cliente: ${created.name}`);
        say(`Cliente "${created.name}" guardado.`, true);
      } else {
        const before = clients.find(c => c.id === editing);
        const updated = await repository.update(editing, draft);
        apply([...clients.filter(c => c.id !== editing), updated]);
        const renamed = before && before.name !== updated.name ? ` (antes "${before.name}")` : '';
        await logSystemEvent('KANBAN', 'EDITAR CLIENTE', userName, `editó al cliente: ${updated.name}${renamed}`);
        say(`Cliente "${updated.name}" actualizado.`, true);
      }
      cancelEdit();
    } catch (err) {
      say(err instanceof Error && err.name === 'ClientExistsError' ? err.message : describeFirestoreError(err), false);
    } finally {
      setIsSaving(false);
    }
  };

  const remove = async (c: Client) => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      await repository.delete(c.id);
      apply(clients.filter(x => x.id !== c.id));
      setConfirmDeleteId(null);
      await logSystemEvent('KANBAN', 'BORRAR CLIENTE', userName, `borró al cliente: ${c.name}`);
      say(`Cliente "${c.name}" borrado.`, true);
    } catch (err) {
      say(describeFirestoreError(err), false);
    } finally {
      setIsSaving(false);
    }
  };

  const renderForm = (title: string) => (
    <form onSubmit={save} className="space-y-3 rounded-xl border border-orange-200 bg-orange-50/50 p-3">
      <p className="text-xs font-extrabold uppercase tracking-wider text-orange-800">{title}</p>
      <div>
        <label htmlFor="cm-name" className="mb-1 block text-xs font-bold text-slate-600">Nombre del cliente:</label>
        <input id="cm-name" type="text" value={draft.name} maxLength={CLIENT_NAME_MAX_LENGTH} onChange={e => setDraft({ ...draft, name: e.target.value })} className={inputClass} required autoFocus />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="cm-phone" className="mb-1 block text-xs font-bold text-slate-600">Teléfono:</label>
          <input id="cm-phone" type="tel" value={draft.phone} placeholder="Ej. 4421234567" onChange={e => setDraft({ ...draft, phone: e.target.value })} className={inputClass} />
        </div>
        <div>
          <label htmlFor="cm-email" className="mb-1 block text-xs font-bold text-slate-600">Correo:</label>
          <input id="cm-email" type="email" value={draft.email} placeholder="cliente@correo.com" onChange={e => setDraft({ ...draft, email: e.target.value })} className={inputClass} />
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={cancelEdit} disabled={isSaving} className="min-h-11 rounded-lg bg-soft px-4 text-sm font-bold text-ink transition hover:bg-gray-200 cursor-pointer">
          Cancelar
        </button>
        <button type="submit" disabled={isSaving} className="min-h-11 rounded-lg bg-orange-600 px-4 text-sm font-bold text-white transition hover:bg-orange-700 disabled:opacity-60 cursor-pointer">
          {isSaving ? 'Guardando…' : 'Guardar cliente'}
        </button>
      </div>
    </form>
  );

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-[#1C1714]/45 p-4 backdrop-blur-xs animate-fadeIn"
      onClick={() => { if (!isSaving) onClose(); }}
    >
      <div
        className="relative flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl animate-scaleUp sm:p-7"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Clientes guardados"
      >
        <ModalCloseButton />
        <div className="ui-modal-head [--modal-head-top:-1.25rem] sm:[--modal-head-top:-1.75rem] -mx-5 -mt-5 px-5 pt-5 sm:-mx-7 sm:-mt-7 sm:px-7 sm:pt-7 mb-4 border-b border-gray-100 pb-3">
          <h2 className="flex items-center gap-2 text-lg font-extrabold uppercase tracking-wide text-slate-900">
            <UsersRound className="size-5 text-orange-600" strokeWidth={2.2} aria-hidden="true" />
            Clientes guardados
          </h2>
          <p className="mt-1 text-xs text-muted">Los cambios aplican a órdenes nuevas; las órdenes ya creadas conservan sus datos.</p>
        </div>

        <div className="mb-3 flex flex-col gap-2 sm:flex-row">
          <label className="relative flex-1">
            <span className="sr-only">Buscar cliente</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" strokeWidth={2.2} aria-hidden="true" />
            <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar por nombre, teléfono o correo" className={`${inputClass} pl-9`} />
          </label>
          {canEdit && editing !== 'new' && (
            <button type="button" onClick={startNew} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-orange-600 px-4 text-sm font-bold text-white transition hover:bg-orange-700 cursor-pointer">
              <Plus className="size-4" strokeWidth={2.6} aria-hidden="true" /> Nuevo cliente
            </button>
          )}
        </div>

        {notice && (
          <p role="status" className={`mb-3 rounded-lg p-2.5 text-sm font-bold ${notice.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>
            {notice.text}
          </p>
        )}

        {editing === 'new' && <div className="mb-3">{renderForm('Nuevo cliente')}</div>}

        {error ? (
          <div className="rounded-xl bg-red-50 p-3 text-sm font-bold text-red-800">
            {error}
            <button type="button" onClick={load} className="ml-2 inline-flex items-center gap-1 underline cursor-pointer">
              <RefreshCw className="size-3.5" aria-hidden="true" /> Reintentar
            </button>
          </div>
        ) : isLoading && clients.length === 0 ? (
          <div className="space-y-2" aria-label="Cargando clientes">
            {[0, 1, 2].map(i => <div key={i} className="h-16 animate-pulse rounded-xl bg-soft" />)}
          </div>
        ) : shown.length === 0 ? (
          <EmptyState
            icon={UsersRound}
            title={clients.length ? 'Ningún cliente coincide' : 'Aún no hay clientes guardados'}
            description={clients.length ? 'Prueba con otra búsqueda.' : 'Da de alta el primero con "Nuevo cliente" o desde el formulario de una orden.'}
          />
        ) : (
          <ul className="ui-stagger space-y-2">
            {shown.map(c =>
              editing === c.id ? (
                <li key={c.id}>{renderForm(`Editar ${c.name}`)}</li>
              ) : (
                <li key={c.id} className="rounded-xl border border-line bg-white p-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="break-words font-extrabold text-ink">{c.name}</p>
                      <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
                        {c.phone && <span className="inline-flex items-center gap-1"><Phone className="size-3.5" aria-hidden="true" />{c.phone}</span>}
                        {c.email && <span className="inline-flex min-w-0 items-center gap-1 break-all"><Mail className="size-3.5 shrink-0" aria-hidden="true" />{c.email}</span>}
                        {!c.phone && !c.email && <span>Sin datos de contacto</span>}
                      </p>
                    </div>
                    {confirmDeleteId !== c.id && (canEdit || canDelete) && (
                      <div className="flex shrink-0 gap-2">
                        {canEdit && (
                          <button type="button" onClick={() => startEdit(c)} disabled={isSaving} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-line px-3 text-xs font-bold text-ink transition hover:bg-soft cursor-pointer">
                            <Pencil className="size-3.5" strokeWidth={2.2} aria-hidden="true" /> Editar
                          </button>
                        )}
                        {canDelete && (
                          <button type="button" onClick={() => setConfirmDeleteId(c.id)} disabled={isSaving} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-red-200 px-3 text-xs font-bold text-red-700 transition hover:bg-red-50 cursor-pointer">
                            <Trash2 className="size-3.5" strokeWidth={2.2} aria-hidden="true" /> Borrar
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {confirmDeleteId === c.id && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50 p-2.5">
                      <p className="text-sm font-bold text-red-800">¿Borrar a {c.name}? Sus órdenes no se borran.</p>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => setConfirmDeleteId(null)} disabled={isSaving} className="min-h-10 rounded-lg bg-white px-3 text-xs font-bold text-ink cursor-pointer">
                          Cancelar
                        </button>
                        <button type="button" onClick={() => remove(c)} disabled={isSaving} className="min-h-10 rounded-lg bg-red-600 px-3 text-xs font-bold text-white transition hover:bg-red-700 disabled:opacity-60 cursor-pointer">
                          Sí, borrar
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              )
            )}
          </ul>
        )}
      </div>
    </div>
  );
};
