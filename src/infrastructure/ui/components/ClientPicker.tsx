import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { Check, Plus, RefreshCw, UserRound } from 'lucide-react';
import { clientIdFromName, findClientByName, type Client } from '../../../domain/entities/Client';
import { revealDelay } from './Motion';

const normalize = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const MAX_SUGGESTIONS = 8;

interface ClientPickerProps {
  /** Nombre escrito en el campo Cliente */
  value: string;
  onChange: (name: string) => void;
  /** Catálogo de clientes guardados */
  clients: Client[];
  /** Al elegir un cliente guardado: el formulario rellena teléfono y correo */
  onSelect: (client: Client) => void;
  /** Teléfono y correo que hay ahora en el formulario (para saber si cambiaron) */
  phone: string;
  email: string;
  /** Puede dar de alta o actualizar clientes */
  canManage: boolean;
  busy?: boolean;
  onSaveNew: () => void;
  onUpdateContact: (client: Client) => void;
  inputClassName: string;
}

/**
 * Campo "Cliente" con lista de clientes guardados. Al escribir muestra los que
 * coinciden; al elegir uno se rellenan los datos de contacto. Si el nombre no
 * está guardado ofrece darlo de alta con el teléfono y correo del formulario.
 */
export const ClientPicker = ({
  value,
  onChange,
  clients,
  onSelect,
  phone,
  email,
  canManage,
  busy = false,
  onSaveNew,
  onUpdateContact,
  inputClassName
}: ClientPickerProps) => {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const listId = useId();

  const matches = useMemo(() => {
    const q = normalize(value.trim());
    const list = q ? clients.filter(c => normalize(c.name).includes(q)) : clients;
    return list.slice(0, MAX_SUGGESTIONS);
  }, [clients, value]);

  const exact = findClientByName(clients, value);
  const contactChanged = !!exact && (exact.phone !== phone.trim() || exact.email !== email.trim());
  const hasContact = phone.trim() !== '' || email.trim() !== '';
  const canSaveName = clientIdFromName(value) !== '';
  const showList = open && matches.length > 0 && !(matches.length === 1 && exact && matches[0].id === exact.id);

  const choose = (client: Client) => {
    onChange(client.name);
    onSelect(client);
    setOpen(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!showList) {
      if (e.key === 'ArrowDown' && matches.length) { setOpen(true); setHighlight(0); e.preventDefault(); }
      return;
    }
    if (e.key === 'ArrowDown') { setHighlight(h => (h + 1) % matches.length); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { setHighlight(h => (h - 1 + matches.length) % matches.length); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(matches[Math.min(highlight, matches.length - 1)]); }
    // Tab acepta la sugerencia (si ya se escribió algo) y deja pasar al siguiente campo
    else if (e.key === 'Tab' && !e.shiftKey && value.trim() !== '') choose(matches[Math.min(highlight, matches.length - 1)]);
    // Esc solo cierra la lista, no la ventana
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); }
  };

  return (
    <div>
      <div className="relative">
        <input
          type="text"
          value={value}
          onChange={e => {
            const name = e.target.value;
            onChange(name);
            setOpen(true);
            setHighlight(0);
            // Nombre escrito completo de un cliente guardado y sin contacto aún: se rellena solo
            const match = findClientByName(clients, name);
            if (match && !hasContact) onSelect(match);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          placeholder={clients.length ? 'Escribe o elige un cliente guardado' : 'Nombre del cliente'}
          autoComplete="off"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          className={inputClassName}
          required
        />

        {showList && (
          <ul
            id={listId}
            role="listbox"
            className="ui-pop ui-select-menu absolute! left-0 right-0 top-full z-20! mt-1 max-h-64"
            onMouseDown={e => e.preventDefault()}
          >
            {matches.map((c, i) => (
              <li
                key={c.id}
                role="option"
                aria-selected={i === highlight}
                onClick={() => choose(c)}
                onMouseEnter={() => setHighlight(i)}
                style={revealDelay(i, 50, 300)}
                className={`ui-pop-item flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[10px] px-3 py-2 text-sm transition-colors ${i === highlight ? 'bg-orange-50' : ''}`}
              >
                <UserRound className="size-4 shrink-0 text-muted" strokeWidth={2} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold text-ink">{c.name}</span>
                  <span className="block truncate text-xs text-muted">
                    {[c.phone, c.email].filter(Boolean).join(' · ') || 'Sin datos de contacto'}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Estado del cliente escrito: guardado, cambió su contacto o es nuevo */}
      {value.trim() !== '' && !showList && (
        <div className="mt-1.5 min-h-6 text-xs">
          {exact && !contactChanged && (
            <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
              <Check className="size-3.5" strokeWidth={2.6} aria-hidden="true" /> Cliente guardado
            </span>
          )}
          {exact && contactChanged && canManage && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onUpdateContact(exact)}
              className="inline-flex items-center gap-1 font-bold text-orange-700 hover:underline disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className="size-3.5" strokeWidth={2.4} aria-hidden="true" />
              Actualizar contacto guardado de {exact.name}
            </button>
          )}
          {!exact && canManage && canSaveName && (
            hasContact ? (
              <button
                type="button"
                disabled={busy}
                onClick={onSaveNew}
                className="inline-flex items-center gap-1 font-bold text-orange-700 hover:underline disabled:opacity-50 cursor-pointer"
              >
                <Plus className="size-3.5" strokeWidth={2.6} aria-hidden="true" />
                Guardar “{value.trim()}” como cliente nuevo
              </button>
            ) : (
              <span className="text-muted">Cliente nuevo: escribe su teléfono o correo para poder guardarlo.</span>
            )
          )}
        </div>
      )}
    </div>
  );
};
