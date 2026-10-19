import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { firstAccessiblePath } from '../lib/permissions';

export default function NoAccess() {
  const { user } = useAuth();
  const destination = firstAccessiblePath(user);
  return <div className="empty no-access">
    <h1>Sin permiso</h1>
    <p className="muted">No tienes acceso a esta sección</p>
    <Link className="btn primary" to={destination}>Ir a una sección disponible</Link>
  </div>;
}
