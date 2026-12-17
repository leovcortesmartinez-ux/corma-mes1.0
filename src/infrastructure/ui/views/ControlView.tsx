import { useState, useEffect } from 'react';
import { User, ROLES, type Role } from '../../../domain/entities/User';
import { FirestoreUserRepository } from '../../../adapters/repositories/FirestoreUserRepository';
import { callAccountsApi } from '../../auth/accountsApi';
import { normalizeUsername, validatePassword, validateUsername } from '../../../domain/accountIdentity';
import { useSubmitLock } from '../hooks/useSubmitLock';
import { logSystemEvent } from '../../services/systemLogger';
import { DatabaseZap, RefreshCw, UserPlus, UsersRound } from 'lucide-react';
import { ToastBanner } from '../components/ToastBanner';
import { SkeletonRows } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { useCommandIntent } from '../commandIntents';
import { revealDelay } from '../components/Motion';
import { ModalCloseButton } from '../components/ModalCloseButton';
import { StorageUsageCard } from '../components/StorageUsageCard';
import { ClientsManager } from '../components/ClientsManager';
import { DataMaintenanceModal } from '../components/DataMaintenanceModal';
import { Select } from '../components/Select';
import { ContextMenu } from '../components/ContextMenu';
import { Avatar } from '../components/Avatar';
import { useProfilePhotos } from '../../services/profilePhotos';

const userRepository = new FirestoreUserRepository();

interface ControlViewProps {
  userName?: string;
}

export const ControlView = ({ userName = '' }: ControlViewProps) => {
  const { photoFor } = useProfilePhotos();
  const [isClientsOpen, setIsClientsOpen] = useState(false);
  const [isDataOpen, setIsDataOpen] = useState(false);
  const [users, setUsers] = useState<User[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isClosingModal, setIsClosingModal] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isClosingDelete, setIsClosingDelete] = useState(false);
  
  const [toast, setToast] = useState<{ message: string; type: 'error' | 'success' } | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [formName, setFormName] = useState('');
  const [formRole, setFormRole] = useState<Role>('Operador');
  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const { isSubmitting, runLocked } = useSubmitLock();

  const showToast = (message: string, type: 'error' | 'success' = 'error') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  const loadUsers = async () => {
    setIsLoading(true);
    try {
      const data = await userRepository.getAll();
      setUsers(data);
    } catch (error: any) {
      showToast(`Error al cargar usuarios: ${error.message}`, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const handleGlobalClick = () => {
    setSelectedUserId(null);
    setContextMenu(null);
  };

  const handleContextMenu = (e: React.MouseEvent, id?: string) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedUserId(id || null);
    setContextMenu({ x: e.clientX, y: e.clientY });
  };

  const closeModal = () => {
    // Se quita al instante: la animación global (useGlobalMotion) deja una copia
    // que se encoge a 0.95 y se cierra de regreso hacia el botón que abrió la ventana.
    setIsModalOpen(false);
    setIsClosingModal(false);
  };

  const closeDeleteModal = () => {
    // Se quita al instante: la animación global (useGlobalMotion) deja una copia
    // que se encoge a 0.95 y se cierra de regreso hacia el botón que abrió la ventana.
    setIsDeleteModalOpen(false);
    setIsClosingDelete(false);
  };

  const handleOpenEdit = (user: User) => {
    setEditingId(user.id);
    setFormName(user.name);
    setFormRole(user.role);
    setFormUsername(user.username);
    setFormPassword('');
    setIsModalOpen(true);
  };

  const handleOpenCreate = () => {
    setEditingId(null);
    setFormName('');
    setFormRole('Operador');
    setFormUsername('');
    setFormPassword('');
    setIsModalOpen(true);
  };

  const editingUser = editingId ? users.find(u => u.id === editingId) ?? null : null;
  /** Perfil del sistema anterior (sin usuario de acceso): se le asigna usuario y contraseña. */
  const isActivating = !!editingUser && !editingUser.hasAccess;

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    const name = formName.trim();
    const username = normalizeUsername(formUsername);
    const passwordChanged = formPassword !== '';

    const problem =
      (!editingUser || isActivating ? validateUsername(username) : null) ??
      (!editingUser || isActivating || passwordChanged ? validatePassword(formPassword) : null);
    if (problem) {
      showToast(problem, 'error');
      return;
    }

    void runLocked(async () => {
      try {
        if (editingUser) {
          if (isActivating) {
            await callAccountsApi({ accion: 'activar', id: editingUser.id, usuario: username, contrasena: formPassword });
          }
          await callAccountsApi({
            accion: 'actualizar',
            id: editingUser.id,
            nombre: name,
            rol: formRole,
            ...(passwordChanged && !isActivating ? { contrasena: formPassword } : {})
          });
          await logSystemEvent(
            'CONTROL',
            isActivating ? 'ACTIVAR ACCESO' : 'EDITAR CUENTA',
            userName,
            isActivating
              ? `Se activó el acceso de ${name} con usuario ${username} (Rol: ${formRole})`
              : `Se modificó la cuenta de ${name} (Rol: ${formRole}${passwordChanged ? ', contraseña actualizada' : ''})`
          );
          showToast(isActivating ? `Acceso activado. ${name} ya puede entrar como "${username}".` : 'Usuario actualizado exitosamente.', 'success');
        } else {
          await callAccountsApi({ accion: 'crear', nombre: name, usuario: username, rol: formRole, contrasena: formPassword });
          await logSystemEvent(
            'CONTROL',
            'ALTA DE CUENTA',
            userName,
            `Se creó la cuenta para ${name} con usuario ${username} y rol: ${formRole}`
          );
          showToast(`Cuenta creada. ${name} entra como "${username}".`, 'success');
        }
        closeModal();
        loadUsers();
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'No se pudo guardar la cuenta.', 'error');
      }
    });
  };

  const confirmDelete = () => {
    if (!selectedUserId) return;
    void runLocked(async () => {
      try {
        const userToDelete = users.find(u => u.id === selectedUserId);
        await callAccountsApi({ accion: 'eliminar', id: selectedUserId });
        await logSystemEvent(
          'CONTROL',
          'BAJA DE CUENTA',
          userName,
          `Se dio de baja la cuenta de ${userToDelete?.name || selectedUserId} (Rol: ${userToDelete?.role || 'N/A'})`
        );

        setSelectedUserId(null);
        closeDeleteModal();
        loadUsers();
        showToast('Usuario eliminado del sistema.', 'success');
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'No se pudo dar de baja la cuenta.', 'error');
      }
    });
  };

  const selectedUser = users.find(u => u.id === selectedUserId);

  // Ctrl + K → crear, editar o dar de baja una cuenta (siempre pasa por el modal de confirmación)
  useCommandIntent(
    'CONTROL',
    intent => {
      setContextMenu(null);
      if (intent.action === 'createAccount') {
        handleOpenCreate();
        return;
      }
      const target = users.find(u => u.id === intent.userId);
      if (!target) {
        showToast('No se encontró esa cuenta. Puede que ya se haya dado de baja.', 'error');
        return;
      }
      setSelectedUserId(target.id);
      if (intent.action === 'editAccount') handleOpenEdit(target);
      else setIsDeleteModalOpen(true);
    },
    !isLoading
  );

  return (
    <div className="flex flex-col lg:h-[calc(100vh-150px)] relative select-none pb-1" onClick={handleGlobalClick}>
      
      {/* NOTIFICACIÓN TOAST */}
      <ToastBanner toast={toast} />

      {/* BARRA SUPERIOR DE ACCIONES */}
      <div className="rounded-2xl border border-line bg-white p-4 shadow-sm flex-wrap gap-3 mb-4 flex justify-between items-center shrink-0" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <span className="text-xs font-extrabold text-slate-500 uppercase tracking-wider">Acciones de Control:</span>
        </div>
        <div className="ui-stagger-x grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center">
          <button 
            onClick={() => { if (selectedUser) handleOpenEdit(selectedUser); }} 
            disabled={!selectedUser} 
            className={`min-h-11 px-3.5 py-1.5 rounded-lg text-sm font-bold transition justify-center inline-flex items-center ${selectedUser ? 'bg-white border border-line text-ink hover:bg-soft cursor-pointer' : 'bg-soft text-muted/60 cursor-not-allowed'}`}
          >
            Editar Usuario
          </button>
          <button 
            onClick={() => setIsDeleteModalOpen(true)} 
            disabled={!selectedUser} 
            className={`min-h-11 px-3.5 py-1.5 rounded-lg text-sm font-bold transition justify-center inline-flex items-center ${selectedUser ? 'bg-red-600 hover:bg-red-700 text-white cursor-pointer' : 'bg-soft text-muted/60 cursor-not-allowed'}`}
          >
            Dar de Baja
          </button>
        </div>
      </div>

      {/* ESPACIO DE PLANOS (Vercel Blob); Control solo lo ve el Administrador */}
      <StorageUsageCard />

      {/* CATÁLOGO DE CLIENTES (se usa al crear órdenes en Producción) */}
      <section className="mb-4 shrink-0 rounded-2xl border border-line bg-white p-4 shadow-sm flex flex-wrap items-center justify-between gap-3" onClick={e => e.stopPropagation()} aria-label="Clientes guardados">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-800">
            <UsersRound className="size-4 text-orange-600" strokeWidth={2.2} aria-hidden="true" />
            Clientes guardados
          </h2>
          <p className="mt-1 text-sm text-muted">Edita o borra los clientes que aparecen al crear una orden de trabajo.</p>
        </div>
        <button
          type="button"
          onClick={() => setIsClientsOpen(true)}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-line bg-white px-4 text-sm font-bold text-ink transition hover:bg-soft cursor-pointer"
        >
          Administrar clientes
        </button>
      </section>
      {isClientsOpen && (
        <ClientsManager onClose={() => setIsClientsOpen(false)} canEdit canDelete userName={userName} />
      )}

      {/* CONTROL MANUAL DE DATOS: corregir el Panel y borrar registros por sección */}
      <section className="mb-4 shrink-0 rounded-2xl border border-line bg-white p-4 shadow-sm flex flex-wrap items-center justify-between gap-3" onClick={e => e.stopPropagation()} aria-label="Control manual de datos">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-800">
            <DatabaseZap className="size-4 text-orange-600" strokeWidth={2.2} aria-hidden="true" />
            Control manual de datos
          </h2>
          <p className="mt-1 text-sm text-muted">Corrige los números del Panel o borra registros de Producción, Inventario, Historial y RH.</p>
        </div>
        <button
          type="button"
          onClick={() => setIsDataOpen(true)}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-line bg-white px-4 text-sm font-bold text-ink transition hover:bg-soft cursor-pointer"
        >
          Manipular datos
        </button>
      </section>
      {isDataOpen && <DataMaintenanceModal onClose={() => setIsDataOpen(false)} userName={userName} />}

      {/* TABLA PRINCIPAL DE USUARIOS */}
      <div className="rounded-2xl border border-line bg-white shadow-sm flex-1 flex flex-col overflow-hidden" onContextMenu={(e) => handleContextMenu(e)}>
        <div className="p-3 border-b border-gray-200 bg-slate-50 flex justify-between items-center shrink-0">
          <h2 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">Cuentas Registradas en el Sistema</h2>
          {isLoading && (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted font-bold" role="status">
              <RefreshCw className="size-3.5 animate-spin" strokeWidth={2.2} aria-hidden="true" />
              {users.length > 0 ? 'Actualizando' : 'Cargando cuentas'}
            </span>
          )}
        </div>
        
        <div className="flex-1 overflow-auto min-h-0">
          <table className="ui-rtable w-full text-left border-collapse sm:min-w-[560px] sm:table-fixed">
            <thead className="bg-slate-100 sticky top-0 z-10 border-b border-gray-200">
              <tr>
                <th className="p-3 text-xs font-extrabold text-slate-600 uppercase w-[20%]">Usuario</th>
                <th className="p-3 text-xs font-extrabold text-slate-600 uppercase w-[40%]">Nombre de Usuario</th>
                <th className="p-3 text-xs font-extrabold text-slate-600 uppercase w-[20%]">Rol</th>
                <th className="p-3 text-xs font-extrabold text-slate-600 uppercase w-[20%] text-center">Estado</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && users.length === 0 ? (
                <SkeletonRows rows={5} cols={4} />
              ) : users.length === 0 ? (
                <tr><td colSpan={4}>
                  <EmptyState
                    icon={UserPlus}
                    compact
                    title="No hay cuentas registradas"
                    description="Crea las cuentas de administradores, operadores y RH para que puedan entrar al sistema."
                    actions={[{ label: 'Crear cuenta', icon: UserPlus, onClick: handleOpenCreate }]}
                  />
                </td></tr>
              ) : (
                users.map((user, index) => {
                  const isSelected = selectedUserId === user.id;
                  let rowClass = "ui-reveal border-b cursor-pointer transition-colors ";
                  // Marca naranja de selección con sombra interior en la primera celda: un borde
                  // izquierdo en la fila desplaza toda la tabla 2px (border-collapse) y deja ver blanco
                  if (isSelected) rowClass += "bg-orange-50 border-orange-200 sm:[&>td:first-child]:shadow-[inset_4px_0_0_var(--color-orange-500)] max-sm:border-l-4 max-sm:border-l-orange-500";
                  else rowClass += "hover:bg-slate-50 border-gray-100";

                  return (
                    <tr 
                      key={user.id} 
                      style={revealDelay(index)}
                      onClick={(e) => { 
                        e.stopPropagation();
                        setSelectedUserId(user.id); 
                        setContextMenu(null); 
                      }}
                      onContextMenu={(e) => handleContextMenu(e, user.id)}
                      className={rowClass}
                    >
                      <td data-label="Usuario" className="p-3 text-xs text-slate-700 font-mono truncate" title={`ID del sistema: ${user.id}`}>
                        {user.hasAccess ? user.username : <span className="text-muted">—</span>}
                      </td>
                      <td data-label="Nombre" className="p-3 text-xs font-bold text-slate-900 truncate">
                        <span className="flex min-w-0 items-center gap-2">
                          <Avatar name={user.name} photo={photoFor(user.id)} className="size-7 text-[11px]" />
                          <span className="truncate">{user.name}</span>
                        </span>
                      </td>
                      <td data-label="Rol" className="p-3 text-xs font-medium truncate">
                        <span className={`px-2 py-0.5 rounded border text-xs font-bold ${
                          user.role === 'Administrador'
                            ? 'bg-orange-600 text-white border-orange-600'
                            : user.role === 'RH'
                            ? 'bg-orange-50 text-orange-800 border-orange-200'
                            : 'bg-slate-100 text-slate-700 border-slate-300'
                        }`}>
                          {user.role}
                        </span>
                      </td>
                      <td data-label="Estado" className="p-3 text-xs text-center">
                        {user.hasAccess ? (
                          <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold px-2.5 py-0.5 rounded-full">
                            Activa
                          </span>
                        ) : (
                          <span
                            className="bg-amber-50 text-amber-800 border border-amber-200 text-xs font-bold px-2.5 py-0.5 rounded-full"
                            title="Cuenta del sistema anterior: edítala para asignarle usuario y contraseña"
                          >
                            Sin acceso
                          </span>
                        )}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MENÚ CONTEXTUAL */}
      {contextMenu && (
        <ContextMenu key={`${contextMenu.x}-${contextMenu.y}`} x={contextMenu.x} y={contextMenu.y} className="z-50" onClick={(e) => e.stopPropagation()}>
          <button className="w-full text-left px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 transition cursor-pointer" onClick={() => { setContextMenu(null); handleOpenCreate(); }}>Crear Registro</button>
          
          {selectedUser && (
            <>
              <button className="w-full text-left px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 transition cursor-pointer" onClick={() => { setContextMenu(null); handleOpenEdit(selectedUser); }}>Editar Registro</button>
              <div className="h-px bg-gray-100 my-1 mx-2"></div>
              <button className="min-h-11 w-full text-left px-4 py-2 text-sm text-red-600 hover:bg-red-50 font-bold transition cursor-pointer" onClick={() => { setContextMenu(null); setIsDeleteModalOpen(true); }}>Dar de Baja</button>
            </>
          )}
        </ContextMenu>
      )}

      {/* BOTÓN FLOTANTE NUEVO USUARIO */}
      <button 
        onClick={(e) => { e.stopPropagation(); setContextMenu(null); handleOpenCreate(); }}
        className="fixed bottom-5 right-5 sm:bottom-8 sm:right-8 bg-orange-600 hover:bg-orange-700 text-white w-16 h-16 rounded-full shadow-[0_12px_28px_rgb(238_106_31/0.35)] transition-all duration-200 hover:scale-105 active:scale-95 z-40 cursor-pointer flex items-center justify-center group"
        title="Dar de Alta Nueva Cuenta"
      >
        <svg className="w-6 h-6 text-white transition-transform duration-200 group-hover:rotate-90" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15"></path>
        </svg>
      </button>

      {/* MODAL: REGISTRO / EDICIÓN */}
      {isModalOpen && (
        <div className={`fixed inset-0 bg-[#1C1714]/45 flex items-center justify-center z-50 p-4 ${isClosingModal ? 'animate-fadeOut' : 'animate-fadeIn'}`} onClick={closeModal}>
          <div className={`relative bg-white rounded-2xl shadow-2xl w-full max-w-sm max-h-[92dvh] overflow-y-auto ${isClosingModal ? 'animate-scaleDown' : 'animate-scaleUp'}`} onClick={e => e.stopPropagation()}>
            <ModalCloseButton />
            <div className="ui-modal-head p-5 border-b border-gray-100"><h3 className="text-lg font-extrabold text-ink">{isActivating ? 'Activar Acceso' : editingId ? 'Editar Cuenta' : 'Alta de Cuenta'}</h3></div>
            <form onSubmit={handleSubmitForm} className="p-6 flex flex-col gap-4">
              
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Nombre del Usuario</label>
                <input type="text" required value={formName} onChange={e => setFormName(e.target.value)} placeholder="Ej. Juan Pérez" className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500" />
              </div>
              
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Rol / Permisos</label>
                <Select value={formRole} onChange={e => setFormRole(ROLES.find(r => r === e.target.value) ?? 'Operador')} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 font-medium">
                  <option value="Operador">Operador</option>
                  <option value="RH">Recursos Humanos</option>
                  <option value="Administrador">Administrador</option>
                </Select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Usuario para entrar {editingUser && !isActivating && <span className="text-slate-400 font-normal">(no se puede cambiar)</span>}
                </label>
                <input
                  type="text"
                  required={!editingUser || isActivating}
                  disabled={!!editingUser && !isActivating}
                  value={formUsername}
                  onChange={e => setFormUsername(e.target.value)}
                  onBlur={() => setFormUsername(prev => normalizeUsername(prev))}
                  placeholder="Ej. jperez"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 font-mono disabled:bg-slate-50 disabled:text-slate-500"
                />
                {(!editingUser || isActivating) && (
                  <p className="mt-1 text-xs text-slate-500">Sin espacios ni acentos. Es lo que la persona escribirá al iniciar sesión.</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Contraseña {editingUser && !isActivating && <span className="text-slate-400 font-normal">(Dejar en blanco para no cambiar)</span>}
                </label>
                <input 
                  type="password" 
                  required={!editingUser || isActivating} 
                  value={formPassword} 
                  onChange={e => setFormPassword(e.target.value)} 
                  placeholder={editingUser && !isActivating ? '••••••••' : 'Mínimo 6 caracteres'}
                  autoComplete="new-password"
                  className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 font-mono" 
                />
                {editingUser && !isActivating && formPassword !== '' && (
                  <p className="mt-1 text-xs text-slate-500">Sus sesiones abiertas en otros equipos se cerrarán en menos de una hora.</p>
                )}
              </div>

              <div className="flex justify-end gap-3 mt-4 pt-4 border-t border-gray-100">
                <button type="button" onClick={closeModal} className="min-h-11 px-4 py-2 bg-slate-100 text-slate-700 font-bold rounded-lg hover:bg-slate-200 transition text-sm cursor-pointer">Cancelar</button>
                <button type="submit" disabled={isSubmitting} className="min-h-11 px-5 py-2 bg-orange-600 hover:bg-orange-700 text-white font-bold rounded-lg transition shadow-xs text-sm cursor-pointer disabled:cursor-wait disabled:opacity-80">
                  {isSubmitting ? 'Guardando…' : isActivating ? 'Activar Acceso' : editingId ? 'Guardar Cambios' : 'Registrar Cuenta'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL DE ELIMINACIÓN */}
      {isDeleteModalOpen && (
        <div className={`fixed inset-0 bg-[#1C1714]/45 flex items-center justify-center z-50 p-4 ${isClosingDelete ? 'animate-fadeOut' : 'animate-fadeIn'}`} onClick={closeDeleteModal}>
          <div className={`relative bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[92dvh] overflow-y-auto p-7 text-center ${isClosingDelete ? 'animate-scaleDown' : 'animate-scaleUp'}`} onClick={e => e.stopPropagation()}>
            <ModalCloseButton />
            <h3 className="text-lg font-extrabold text-slate-900 mb-2">¿Dar de Baja Cuenta?</h3>
            <p className="text-sm text-slate-600 mb-6 font-medium px-2">
              El usuario <span className="font-bold text-slate-900 break-all">"{selectedUser?.name}"</span> perderá su acceso al sistema MES inmediatamente. Esta acción es irreversible.
            </p>
            
            <div className="flex justify-center gap-3">
              <button type="button" onClick={closeDeleteModal} className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition cursor-pointer text-xs">Cancelar</button>
              <button type="button" onClick={confirmDelete} disabled={isSubmitting} className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg shadow transition cursor-pointer text-xs disabled:cursor-wait disabled:opacity-80">{isSubmitting ? 'Dando de baja…' : 'Sí, Dar de Baja'}</button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};