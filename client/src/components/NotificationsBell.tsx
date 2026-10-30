import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bell, Check, CheckCheck, AlertTriangle, AlertCircle, Package, X,
  FileText, CreditCard, Clock, ChevronRight, ShieldAlert, Sparkles,
} from 'lucide-react';
import { api } from '../lib/api';

export type NotificationItem = {
  id: string;
  type: 'danger' | 'warning' | 'info';
  category: string;
  category_key: 'subscription' | 'sales' | 'purchases' | 'inventory' | 'tax' | string;
  title: string;
  message: string;
  link: string;
  action_label?: string;
  created_at?: string;
  priority?: number;
  read: boolean;
};

export default function NotificationsBell() {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [loading, setLoading] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  const fetchNotifications = async () => {
    try {
      const data = await api.get('/notifications');
      setNotifications(data.notifications || []);
      setUnreadCount(data.unread_count || 0);
    } catch {
      // Silencioso en caso de error de red
    }
  };

  useEffect(() => {
    fetchNotifications();
    const interval = setInterval(fetchNotifications, 60000); // Refresca cada 60s
    return () => clearInterval(interval);
  }, []);

  // Cierra al hacer click fuera
  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const markAsRead = async (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    try {
      await api.post('/notifications/read', { id });
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, read: true } : n))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // Silencioso
    }
  };

  const markAsUnread = async (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    try {
      await api.post('/notifications/unread', { id });
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, read: false } : n))
      );
      setUnreadCount((c) => c + 1);
    } catch {
      // Silencioso
    }
  };

  const markAllAsRead = async () => {
    if (notifications.length === 0) return;
    const ids = notifications.filter((n) => !n.read).map((n) => n.id);
    if (ids.length === 0) return;
    try {
      setLoading(true);
      await api.post('/notifications/read', { all: true, ids });
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadCount(0);
    } catch {
      // Silencioso
    } finally {
      setLoading(false);
    }
  };

  const dismiss = async (ids: string[], clearAll = false) => {
    const before = notifications;
    const removed = before.filter((item) => ids.includes(item.id));
    setNotifications(before.filter((item) => !ids.includes(item.id)));
    setUnreadCount((count) => Math.max(0, count - removed.filter((item) => !item.read).length));
    try { await api.post('/notifications/dismiss', { all: true, ids, ...(clearAll ? { clear_all: true } : {}) }); }
    catch {
      setNotifications(before);
      setUnreadCount(before.filter((item) => !item.read).length);
    }
  };

  const handleAction = (item: NotificationItem) => {
    if (!item.read) {
      markAsRead(item.id);
    }
    setOpen(false);
    navigate(item.link);
  };

  const displayed = notifications.filter((n) => {
    if (filter === 'unread') return !n.read;
    return true;
  });

  const getCategoryIcon = (key: string) => {
    switch (key) {
      case 'subscription':
        return <CreditCard size={15} />;
      case 'sales':
        return <FileText size={15} />;
      case 'purchases':
        return <Clock size={15} />;
      case 'inventory':
        return <Package size={15} />;
      case 'tax':
        return <ShieldAlert size={15} />;
      default:
        return <AlertCircle size={15} />;
    }
  };

  return (
    <div className="notif-wrapper" ref={menuRef}>
      <button
        type="button"
        className={`btn ghost icon notif-bell-btn ${open ? 'active' : ''}`}
        onClick={() => {
          setOpen(!open);
          if (!open) fetchNotifications();
        }}
        aria-label={`Notificaciones ${unreadCount > 0 ? `(${unreadCount} pendientes)` : ''}`}
        aria-expanded={open}
        title="Centro de notificaciones y novedades"
      >
        <Bell size={18} />
        {unreadCount > 0 && (
          <span className="notif-badge">
            <span className="notif-badge-ping" />
            <span className="notif-badge-count">{unreadCount > 9 ? '9+' : unreadCount}</span>
          </span>
        )}
      </button>

      {open && (
        <div className="notif-flyout" role="dialog" aria-label="Notificaciones del sistema">
          {/* Encabezado */}
          <div className="notif-header">
            <div className="notif-header-title">
              <span className="notif-header-icon">
                <Bell size={16} />
              </span>
              <span style={{ fontWeight: 700, fontSize: 14 }}>Notificaciones</span>
              {unreadCount > 0 ? (
                <span className="notif-header-pill">{unreadCount} pendientes</span>
              ) : (
                <span className="notif-header-pill pill-green">Al día</span>
              )}
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                className="btn ghost sm notif-mark-all"
                onClick={markAllAsRead}
                disabled={loading}
                title="Marcar todas como leídas"
              >
                <CheckCheck size={14} />
                <span>Marcar todo leído</span>
              </button>
            )}
          </div>

          {/* Filtros */}
          <div className="notif-filters">
            <button
              type="button"
              className={`notif-filter-tab ${filter === 'all' ? 'active' : ''}`}
              onClick={() => setFilter('all')}
            >
              Todas ({notifications.length})
            </button>
            <button
              type="button"
              className={`notif-filter-tab ${filter === 'unread' ? 'active' : ''}`}
              onClick={() => setFilter('unread')}
            >
              No leídas ({unreadCount})
            </button>
            {notifications.length > 0 && (
              <button
                type="button"
                className="btn ghost sm notif-mark-all notif-clear-all"
                onClick={() => dismiss(notifications.map((item) => item.id), true)}
                disabled={loading}
                aria-label="Limpiar todas las notificaciones"
                title="Limpiar todas las notificaciones"
              >
                Limpiar todas
              </button>
            )}
          </div>

          {/* Lista de Notificaciones */}
          <div className="notif-list">
            {displayed.length === 0 ? (
              <div className="notif-empty">
                <div className="notif-empty-icon">
                  <Sparkles size={24} />
                </div>
                <div className="notif-empty-title">
                  {filter === 'unread' ? '¡Sin pendientes!' : '¡Todo al día!'}
                </div>
                <div className="notif-empty-sub">
                  {filter === 'unread'
                    ? 'Has revisado todos tus avisos pendientes.'
                    : 'No tienes alertas ni avisos pendientes en el sistema.'}
                </div>
              </div>
            ) : (
              displayed.map((item) => (
                <div
                  key={item.id}
                  className={`notif-item ${item.read ? 'read' : 'unread'} ${item.type}`}
                  onClick={() => handleAction(item)}
                >
                  <div className={`notif-item-icon ${item.type}`}>
                    {getCategoryIcon(item.category_key)}
                  </div>

                  <div className="notif-item-content">
                    <div className="notif-item-top">
                      <span className={`notif-cat-pill ${item.category_key}`}>
                        {item.category}
                      </span>
                      {!item.read && <span className="notif-unread-dot" title="No leída" />}
                      <span className="notif-time-ago">
                        {item.type === 'danger' ? 'Crítico' : 'Aviso'}
                      </span>
                    </div>

                    <div className="notif-item-title">{item.title}</div>
                    <div className="notif-item-message">{item.message}</div>

                    <div className="notif-item-actions">
                      <button
                        type="button"
                        className="notif-action-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAction(item);
                        }}
                      >
                        <span>{item.action_label || 'Ver detalle'}</span>
                        <ChevronRight size={13} />
                      </button>

                      <button
                        type="button"
                        className="notif-read-toggle"
                        onClick={(e) => (item.read ? markAsUnread(item.id, e) : markAsRead(item.id, e))}
                        title={item.read ? 'Marcar como no leída' : 'Marcar como leída'}
                      >
                        {item.read ? (
                          <span className="notif-read-check read">
                            <CheckCheck size={13} />
                          </span>
                        ) : (
                          <span className="notif-read-check unread">
                            <Check size={13} />
                          </span>
                        )}
                      </button>
                      <button type="button" className="notif-read-toggle" aria-label="Eliminar notificación" title="Eliminar notificación" onClick={(e) => { e.stopPropagation(); dismiss([item.id]); }}><X size={14} /></button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Pie del menú */}
          <div className="notif-footer">
            <Link
              to="/configuracion"
              className="notif-footer-link"
              onClick={() => setOpen(false)}
            >
              Configuración de la empresa
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
