import { FormEvent, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useConfirm } from '../components/ui';

type Review = {
  id: number;
  rating: number;
  body: string;
  display_name: string;
  display_role: string | null;
  show_company: number;
  company_label: string | null;
  status: string;
  admin_note: string | null;
  updated_at: string;
};

type Mine = { review: Review | null; eligible: boolean; reason: string | null };

type PlatformReview = Review & {
  company_name: string;
  plan_name: string | null;
  company_created_at: string;
};

type ReviewStatus = 'pending' | 'approved' | 'rejected_hidden';

type StatusResult = { reviews: PlatformReview[] };

const reviewStatuses: Record<string, string> = {
  pending: 'En revisión',
  approved: 'Publicada',
  rejected: 'No publicada',
  hidden: 'No publicada',
};

export default function Reviews() {
  const { user } = useAuth();
  const { confirm, dialog } = useConfirm();
  const [mine, setMine] = useState<Mine | null>(null);
  const [rating, setRating] = useState(5);
  const [body, setBody] = useState('');
  const [name, setName] = useState(user?.name || '');
  const [role, setRole] = useState('');
  const [showCompany, setShowCompany] = useState(false);
  const [company, setCompany] = useState('');
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    const data = await api.get<Mine>('/reviews/mine');
    setMine(data);
  }

  useEffect(() => {
    load().catch((loadError: Error) => setError(loadError.message));
  }, []);

  useEffect(() => {
    const review = mine?.review;
    if (!review) return;
    setRating(review.rating);
    setBody(review.body);
    setName(review.display_name);
    setRole(review.display_role || '');
    setShowCompany(Boolean(review.show_company));
    setCompany(review.company_label || '');
    setConsent(true);
  }, [mine?.review?.id]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await api.post('/reviews', {
        rating,
        body,
        display_name: name,
        display_role: role,
        show_company: showCompany,
        company_label: company,
        consent_public: consent,
      });
      await load();
      setNotice('Tu reseña fue enviada para revisión.');
    } catch (submitError: any) {
      setError(submitError.message || 'No se pudo guardar la reseña.');
    } finally {
      setBusy(false);
    }
  }

  async function savePrompt(action: 'snooze' | 'dismiss') {
    setError('');
    setNotice('');
    try {
      await api.post('/reviews/prompt', { action });
      await load();
    } catch (promptError: any) {
      setError(promptError.message || 'No se pudo actualizar el recordatorio.');
    }
  }

  async function removeReview() {
    if (!await confirm('¿Quieres retirar tu reseña? Dejará de mostrarse públicamente.')) return;
    setError('');
    setNotice('');
    try {
      await api.del('/reviews/mine');
      setMine((value) => value ? { ...value, review: null } : value);
      setBody('');
      setConsent(false);
      setNotice('Retiraste tu reseña.');
    } catch (removeError: any) {
      setError(removeError.message || 'No se pudo retirar la reseña.');
    }
  }

  function changeRating(value: number) {
    setRating(value);
  }

  function handleRatingKey(event: React.KeyboardEvent<HTMLButtonElement>) {
    const nextRating = event.key === 'ArrowRight'
      ? Math.min(5, rating + 1)
      : event.key === 'ArrowLeft'
        ? Math.max(1, rating - 1)
        : event.key === 'Home'
          ? 1
          : event.key === 'End'
            ? 5
            : rating;
    if (nextRating === rating) return;
    event.preventDefault();
    setRating(nextRating);
    document.getElementById(`review-rating-${nextRating}`)?.focus();
  }

  const status = reviewStatuses[mine?.review?.status || ''] || '';
  const statusClass = mine?.review?.status === 'pending'
    ? 'amber'
    : mine?.review?.status === 'approved'
      ? 'green'
      : 'gray';

  return (
    <div className="page rv-page">
      <header className="page-head">
        <div>
          <h1>Mi reseña</h1>
          <p className="sub">Comparte cómo te ayuda CUÁDRATE.</p>
        </div>
      </header>

      {error && !(mine?.eligible || mine?.review) && (
        <div className="alert error rv-alert" role="alert">{error}</div>
      )}
      {notice && <div className="alert success rv-alert" role="status">{notice}</div>}

      {mine?.review && (
        <section className="card card-pad rv-status-card" aria-label="Estado de tu reseña">
          <div className="rv-status-heading">
            <div>
              <p className="rv-kicker">Estado actual</p>
              <h2><span className={`badge ${statusClass}`}>{status}</span></h2>
            </div>
            <button className="btn danger" type="button" onClick={removeReview}>
              Retirar reseña
            </button>
          </div>
          {mine.review.admin_note && (
            <div className="alert info rv-admin-note">
              <strong>Nota de administración</strong>
              <p>{mine.review.admin_note}</p>
            </div>
          )}
        </section>
      )}

      {mine === null ? (
        <section className="card card-pad rv-form"><p className="muted">Cargando tu reseña…</p></section>
      ) : (mine.eligible || mine.review) ? (
        <form className="card card-pad rv-form" onSubmit={submit}>
          {error && <div className="alert error" role="alert">{error}</div>}
          {!mine.review && mine.eligible && (
            <div className="rv-prompt-actions">
              <p className="muted">Puedes escribirla ahora o guardar el recordatorio para después.</p>
              <div className="rv-button-row">
                <button className="btn ghost" type="button" onClick={() => savePrompt('snooze')}>
                  Recordármelo luego
                </button>
                <button className="btn ghost" type="button" onClick={() => savePrompt('dismiss')}>
                  No, gracias
                </button>
              </div>
            </div>
          )}

          <fieldset className="rv-rating-field">
            <legend>Tu calificación</legend>
            <div className="rv-stars" role="radiogroup" aria-label="Calificación">
              {[1, 2, 3, 4, 5].map((value) => (
                <button
                  key={value}
                  id={`review-rating-${value}`}
                  className={`rv-star${value <= rating ? ' selected' : ''}`}
                  type="button"
                  role="radio"
                  aria-checked={rating === value}
                  tabIndex={rating === value ? 0 : -1}
                  aria-label={`${value} estrellas`}
                  onClick={() => changeRating(value)}
                  onKeyDown={handleRatingKey}
                >
                  ★
                </button>
              ))}
            </div>
          </fieldset>

          <label className="field rv-body-field">
            Tu experiencia
            <textarea className="input rv-textarea" required minLength={20} maxLength={600} rows={5}
              value={body} onChange={(event) => setBody(event.target.value)} />
            <span className="rv-counter" aria-live="polite">{body.length}/600</span>
            <span className="rv-help">No incluyas enlaces, correos ni teléfonos en tu reseña.</span>
          </label>

          <div className="rv-fields-grid">
            <label className="field">
              Nombre a mostrar
              <input className="input" required minLength={2} maxLength={80} value={name}
                onChange={(event) => setName(event.target.value)} />
            </label>
            <label className="field">
              Cargo (opcional)
              <input className="input" maxLength={100} value={role}
                onChange={(event) => setRole(event.target.value)} />
            </label>
            {showCompany && (
              <label className="field rv-company-field">
                Nombre de la empresa
                <input className="input" required value={company} maxLength={100}
                  onChange={(event) => setCompany(event.target.value)} />
              </label>
            )}
          </div>

          <label className="rv-check">
            <input type="checkbox" checked={showCompany}
              onChange={(event) => setShowCompany(event.target.checked)} />
            <span>Mostrar el nombre de mi empresa</span>
          </label>
          <label className="rv-check rv-consent">
            <input type="checkbox" checked={consent}
              onChange={(event) => setConsent(event.target.checked)} required />
            <span>
              Autorizo que CUÁDRATE publique esta reseña con el nombre indicado. Puedo retirarla cuando quiera.
            </span>
          </label>
          <div className="rv-submit-row">
            <button className="btn primary" type="submit" disabled={busy}>
              {busy ? 'Enviando…' : 'Enviar reseña'}
            </button>
          </div>
        </form>
      ) : (
        <section className="card card-pad rv-empty">
          <h2>Cuando quieras, comparte tu experiencia</h2>
          <p className="muted">
            {mine.reason === 'activity'
              ? 'Registra una factura, venta o gasto en CUÁDRATE y podrás dejar tu reseña.'
              : 'Te avisaremos cuando puedas dejar tu reseña.'}
          </p>
        </section>
      )}
      {dialog}
    </div>
  );
}

export function PlatformReviews() {
  const [status, setStatus] = useState<ReviewStatus>('pending');
  const [rows, setRows] = useState<PlatformReview[]>([]);
  const [counts, setCounts] = useState({ pending: 0, approved: 0, rejected_hidden: 0 });
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  async function load() {
    const [pending, approved, rejected, hidden] = await Promise.all([
      api.get<StatusResult>('/platform/reviews?status=pending'),
      api.get<StatusResult>('/platform/reviews?status=approved'),
      api.get<StatusResult>('/platform/reviews?status=rejected'),
      api.get<StatusResult>('/platform/reviews?status=hidden'),
    ]);
    setCounts({
      pending: pending.reviews.length,
      approved: approved.reviews.length,
      rejected_hidden: rejected.reviews.length + hidden.reviews.length,
    });
    const rejectedRows = [...rejected.reviews, ...hidden.reviews];
    const visible = status === 'pending'
      ? pending.reviews
      : status === 'approved'
        ? approved.reviews
        : rejectedRows;
    setRows(visible);
  }

  useEffect(() => {
    setLoading(true);
    load()
      .catch((loadError: Error) => setError(loadError.message))
      .finally(() => setLoading(false));
  }, [status]);

  async function moderate(row: PlatformReview, action: string) {
    setError('');
    try {
      await api.post(`/platform/reviews/${row.id}/moderate`, {
        action,
        note: notes[row.id] || '',
        expected_updated_at: row.updated_at,
      });
      await load();
    } catch (moderationError: any) {
      if (moderationError.status === 409) {
        await load().catch(() => {});
        setError('La reseña cambió; revísala de nuevo.');
        return;
      }
      setError(moderationError.message || 'No se pudo moderar la reseña.');
    }
  }

  const tabs: { id: ReviewStatus; label: string; count: number }[] = [
    { id: 'pending', label: 'Pendientes', count: counts.pending },
    { id: 'approved', label: 'Publicadas', count: counts.approved },
    { id: 'rejected_hidden', label: 'Rechazadas · Ocultas', count: counts.rejected_hidden },
  ];

  return (
    <div className="page rv-page rv-platform-page">
      <header className="page-head">
        <div>
          <h1>Reseñas de clientes</h1>
          <p className="sub">Revisa el contenido antes de publicarlo en la landing.</p>
        </div>
      </header>
      {error && <div className="alert error rv-alert" role="alert">{error}</div>}
      <nav className="tabs rv-tabs" aria-label="Estados de reseñas">
        {tabs.map((tab) => (
          <button key={tab.id} type="button" className={status === tab.id ? 'active' : ''}
            onClick={() => setStatus(tab.id)} aria-pressed={status === tab.id}>
            {tab.label}<span className="badge gray">{tab.count}</span>
          </button>
        ))}
      </nav>
      {loading ? (
        <p className="muted">Cargando reseñas…</p>
      ) : rows.length === 0 ? (
        <section className="card card-pad rv-empty">
          <h2>No hay reseñas en esta pestaña</h2>
          <p className="muted">Las reseñas que correspondan aparecerán aquí.</p>
        </section>
      ) : (
        <div className="rv-review-list">
          {rows.map((row) => (
            <article className="card card-pad rv-review-card" key={row.id}>
              <div className="rv-review-meta">
                <strong>{row.company_name}</strong>
                <span>{row.plan_name || 'Sin plan'}</span>
                <span>Cuenta desde {new Date(row.company_created_at.replace(' ', 'T'))
                  .toLocaleDateString('es-DO')}</span>
              </div>
              <blockquote className="rv-quote">“{row.body}”</blockquote>
              <p className="rv-author">
                <strong>{row.display_name}</strong>
                {row.display_role && <span> · {row.display_role}</span>}
              </p>
              {status === 'pending' && (
                <label className="field rv-note-field">
                  Nota opcional para el cliente
                  <textarea className="input" rows={2} maxLength={1000} value={notes[row.id] || ''}
                    onChange={(event) => setNotes({ ...notes, [row.id]: event.target.value })} />
                </label>
              )}
              <div className="rv-moderation-actions">
                {status === 'pending' && (
                  <>
                    <button className="btn primary" type="button" onClick={() => moderate(row, 'approve')}>
                      Aprobar
                    </button>
                    <button className="btn" type="button" onClick={() => moderate(row, 'reject')}>
                      Rechazar
                    </button>
                  </>
                )}
                {status === 'approved' && (
                  <button className="btn danger" type="button" onClick={() => moderate(row, 'hide')}>
                    Ocultar
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
