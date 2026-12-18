import { type ChangeEvent, type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import {
  useCreateCredential, useCreatePerson, useDeleteCredential, useDeletePerson,
  useGetAuthStatus, useGetCredentialFile, useGetOverview, useGetPerson,
  useListCredentialFileHistory, useListCredentials, useListPeople, useLogin, useLogout, useUpdatePerson,
  useUploadCredentialFile, useDeleteCredentialFile, useExportCredentialPdfs, useReorderPersonCredentials,
  useGetEmailSettings, useUpdateEmailSettings, useListEmailReminderDeliveries, useRunEmailReminderCheck,
  getGetEmailSettingsQueryKey,
  getListEmailReminderDeliveriesQueryKey,
  getGetAuthStatusQueryKey, getGetOverviewQueryKey,
  getListPeopleQueryKey, getGetPersonQueryKey, getListCredentialsQueryKey, getGetCredentialFileQueryKey,
  getListCredentialFileHistoryQueryKey,
} from '@workspace/api-client-react';
import type { Credential, CredentialFileHistoryEntry, Person, PersonInput, CredentialInput, EmailTemplateSettingsInput, EmailReminderDelivery, EmailReminderRunResult } from '@workspace/api-client-react';
import { Link, Route, Router as WouterRouter, Switch, useLocation, useParams } from 'wouter';
import {
  ArrowDown, ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUp, BadgeCheck, BriefcaseBusiness, CalendarDays, Download,
  Check, ChevronDown, Clock3, FileBadge, FileText, Fingerprint, LoaderCircle, LockKeyhole,
  LogOut, Mail, Plus, Search, ShieldCheck, Trash2, Upload,
  UsersRound, X, AlertTriangle, Settings, Server, Send, CircleCheck, CircleX,
} from 'lucide-react';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { toast } from '@/hooks/use-toast';
import { extractCredentialDetailsFromPdf } from '@/lib/credential-recognition';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 20_000, refetchOnWindowFocus: true } },
});
const MAX_EXPORT_PEOPLE = 100;

type Status = 'valid' | 'expiring' | 'expired' | 'none';
const statusLabel: Record<Status, string> = { valid: 'Valid', expiring: 'Nearing expiry', expired: 'Expired', none: 'No credentials' };

function StatusPill({ status }: { status: Status | string }) {
  const normalized = status in statusLabel ? status as Status : 'none';
  return <span className={`status-pill status-${normalized}`} data-testid={`status-${normalized}`}><i />{statusLabel[normalized]}</span>;
}

function Avatar({ person, size = 'normal' }: { person: Pick<Person, 'firstName' | 'lastName'>; size?: 'normal' | 'large' }) {
  return <div className={`avatar ${size === 'large' ? 'avatar-large' : ''}`} aria-hidden="true">{person.firstName.slice(0, 1)}{person.lastName.slice(0, 1)}</div>;
}

function LoadingRows() {
  return <div className="loading-list" aria-label="Loading records" data-testid="loading-people">{[0, 1, 2, 3].map((n) => <div className="skeleton-row" key={n}><span className="skeleton-dot" /><span className="skeleton-lines"><i /><i /></span><span className="skeleton-chip" /></div>)}</div>;
}

function ErrorPanel({ message, retry }: { message: string; retry: () => void }) {
  return <div className="error-panel" role="alert" data-testid="error-panel"><span className="error-mark"><AlertTriangle size={18} /></span><div><strong>Records unavailable</strong><p>{message}</p></div><button className="button button-quiet" onClick={retry} data-testid="button-retry">Try again</button></div>;
}

function Modal({ title, eyebrow, onClose, children, testId }: { title: string; eyebrow: string; onClose: () => void; children: ReactNode; testId: string }) {
  return <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal-card page-enter" role="dialog" aria-modal="true" aria-labelledby="modal-title" data-testid={testId}>
      <header className="modal-heading"><div><span className="eyebrow">{eyebrow}</span><h2 id="modal-title">{title}</h2></div><button className="icon-button" onClick={onClose} aria-label="Close dialog" data-testid="button-close-dialog"><X size={18} /></button></header>
      {children}
    </section>
  </div>;
}

function RecordShell({ children }: { children: ReactNode }) {
  const [path, navigate] = useLocation();
  const auth = useGetAuthStatus();
  const logout = useLogout();
  const qc = useQueryClient();
  useEffect(() => { if (!auth.isLoading && !auth.data?.authenticated) navigate('/login'); }, [auth.isLoading, auth.data?.authenticated, navigate]);
  if (auth.isLoading) return <main className="auth-loading"><div className="loading-mark"><Fingerprint size={24} /></div><span>Opening the records room</span></main>;
  if (!auth.data?.authenticated) return null;
  return <div className="app-frame record-grain">
    <aside className="sidebar">
      <Link href="/" className="brand-link" data-testid="link-home"><span className="brand-seal"><FileBadge size={20} /></span><span className="brand-word">Credential<span>Room</span><small>ADMIN RECORDS</small></span></Link>
       <div className="side-label">WORKSPACE</div>
      <Link href="/" className={`nav-item ${path === '/' || path.startsWith('/people/') ? 'nav-active' : ''}`} data-testid="link-people"><UsersRound size={17} /><span>People & credentials</span>{(path === '/' || path.startsWith('/people/')) && <ArrowRight size={14} className="nav-trailing" />}</Link>
      <Link href="/settings/email" className={`nav-item ${path === '/settings/email' ? 'nav-active' : ''}`} data-testid="link-email-settings"><Settings size={17} /><span>Email reminders</span>{path === '/settings/email' && <ArrowRight size={14} className="nav-trailing" />}</Link>
      <div className="sidebar-note"><div className="note-icon"><ShieldCheck size={17} /></div><strong>Records stay yours.</strong><p>Qualifications are stored securely on your own server.</p></div>
      <div className="sidebar-bottom"><div className="admin-mark"><span className="admin-avatar">A</span><span><b>Administrator</b><small>Shared-password access</small></span></div><button className="logout-button" disabled={logout.isPending} onClick={() => logout.mutate(undefined, { onSuccess: () => { qc.setQueryData(getGetAuthStatusQueryKey(), { authenticated: false }); qc.clear(); navigate('/login'); } })} data-testid="button-logout" aria-label="Sign out"><LogOut size={17} /></button></div>
    </aside>
    <main className="main-area">
      <header className="topbar"><div className="breadcrumb"><span>Records</span><span className="breadcrumb-slash">/</span><b>{path === '/settings/email' ? 'Email reminders' : path.startsWith('/people/') ? 'Profile' : 'People'}</b></div><div className="topbar-right"><span className="sync-mark"><i /> Self-hosted</span><div className="top-avatar"><LockKeyhole size={15} /></div></div></header>
      <div className="content-area">{children}</div>
    </main>
  </div>;
}

function LoginPage() {
  const [, navigate] = useLocation();
  const auth = useGetAuthStatus();
  const login = useLogin();
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const qc = useQueryClient();
  useEffect(() => { if (auth.data?.authenticated) navigate('/'); }, [auth.data?.authenticated, navigate]);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError('');
    login.mutate({ data: { password } }, {
      onSuccess: () => { qc.setQueryData(getGetAuthStatusQueryKey(), { authenticated: true }); navigate('/'); },
      onError: () => setError('That password could not be verified. Check it and try again.'),
    });
  }
  return <main className="login-page record-grain">
    <section className="login-visual"><div className="login-brand"><span className="brand-seal"><FileBadge size={21} /></span><span className="brand-word">Credential<span>Room</span><small>ADMIN RECORDS</small></span></div>
      <div className="login-manifest"><span className="eyebrow light-eyebrow">THE QUALIFICATION REGISTER</span><h1>Proof, in<br /><em>good order.</em></h1><p>A private, dependable place to keep the qualifications your team relies on.</p><div className="manifest-stamp"><Fingerprint size={18} /><span>PRIVATE RECORDS<br /><b>ON YOUR SERVER</b></span></div></div>
      <div className="login-footnote"><span>01 — SECURE ACCESS</span><span>EST. FOR YOUR ORGANISATION</span></div>
    </section>
    <section className="login-form-side"><div className="login-form-wrap page-enter"><div className="mobile-login-brand"><span className="brand-seal"><FileBadge size={20} /></span><span className="brand-word">Credential<span>Room</span></span></div><div className="login-lock"><LockKeyhole size={20} /></div><span className="eyebrow">ADMINISTRATOR ACCESS</span><h2>Welcome back.</h2><p className="login-copy">Sign in with your shared administrator password to open the register.</p>
      <form onSubmit={submit} className="login-form"><label htmlFor="admin-password">Shared password</label><div className="password-field"><input id="admin-password" type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" placeholder="Enter your password" required data-testid="input-password" /><button type="button" className="password-toggle" onClick={() => setShowPassword(!showPassword)} data-testid="button-toggle-password">{showPassword ? 'Hide' : 'Show'}</button></div>
        {error && <div className="form-error" role="alert" data-testid="text-login-error">{error}</div>}
        <button className="button button-primary login-submit" disabled={login.isPending || !password.trim()} data-testid="button-login">{login.isPending ? <><LoaderCircle size={16} className="spin" /> Checking access</> : <>Open records <ArrowRight size={16} /></>}</button></form>
      <div className="login-assurance"><ShieldCheck size={16} /><span>One shared password. No personal accounts or tracking.</span></div></div><footer className="login-bottom"><span>CredentialRoom</span><span>SELF-HOSTED · PRIVATE BY DESIGN</span></footer></section>
  </main>;
}

function AuthGate({ children }: { children: ReactNode }) {
  const auth = useGetAuthStatus();
  const [, navigate] = useLocation();
  useEffect(() => { if (!auth.isLoading && !auth.data?.authenticated) navigate('/login'); }, [auth.isLoading, auth.data?.authenticated, navigate]);
  if (auth.isLoading) return <main className="auth-loading"><div className="loading-mark"><Fingerprint size={24} /></div><span>Opening the records room</span></main>;
  if (!auth.data?.authenticated) return null;
  return <>{children}</>;
}

function Metric({ label, value, kind, icon: Icon, selected, onClick }: { label: string; value: number; kind: string; icon: typeof ShieldCheck; selected?: boolean; onClick?: () => void }) {
  return <button className={`metric-card metric-${kind} ${selected ? 'metric-selected' : ''}`} onClick={onClick} data-testid={`filter-${kind}`}><span className="metric-icon"><Icon size={17} /></span><span className="metric-copy"><small>{label}</small><b data-testid={`text-total-${kind}`}>{value}</b></span><ArrowDownLeft size={15} className="metric-arrow" /></button>;
}

function PersonModal({ person, onClose }: { person?: Person; onClose: () => void }) {
  const create = useCreatePerson(); const update = useUpdatePerson(); const qc = useQueryClient();
  const [firstName, setFirstName] = useState(person?.firstName ?? '');
  const [lastName, setLastName] = useState(person?.lastName ?? '');
  const [email, setEmail] = useState(person?.email ?? '');
  const [position, setPosition] = useState(person?.position ?? '');
  const [error, setError] = useState('');
  const pending = create.isPending || update.isPending;
  function submit(e: FormEvent) {
    e.preventDefault(); setError('');
    const data: PersonInput = { firstName: firstName.trim(), lastName: lastName.trim(), email: email.trim() || null, position: position.trim() || null };
    const done = () => { qc.invalidateQueries({ queryKey: getListPeopleQueryKey() }); qc.invalidateQueries({ queryKey: getGetOverviewQueryKey() }); if (person) qc.invalidateQueries({ queryKey: getGetPersonQueryKey(person.id) }); onClose(); };
    const failed = () => setError('Unable to save this person. Please try again.');
    if (person) update.mutate({ id: person.id, data }, { onSuccess: done, onError: failed });
    else create.mutate({ data }, { onSuccess: done, onError: failed });
  }
  return <Modal title={person ? 'Edit person' : 'Add a person'} eyebrow={person ? 'PROFILE DETAILS' : 'NEW PROFILE'} onClose={onClose} testId="dialog-person">
    <form className="modal-form" onSubmit={submit}><div className="form-grid"><div className="field"><label htmlFor="firstName">First name</label><input id="firstName" required value={firstName} onChange={(e) => setFirstName(e.target.value)} data-testid="input-first-name" /></div><div className="field"><label htmlFor="lastName">Last name</label><input id="lastName" required value={lastName} onChange={(e) => setLastName(e.target.value)} data-testid="input-last-name" /></div></div>
      <div className="field"><label htmlFor="personEmail">Email address <span>OPTIONAL</span></label><input id="personEmail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@organisation.org" data-testid="input-person-email" /></div>
      <div className="field"><label htmlFor="personPosition">Position <span>OPTIONAL</span></label><input id="personPosition" value={position} onChange={(e) => setPosition(e.target.value)} placeholder="e.g. Site supervisor" data-testid="input-person-position" /></div>
      {error && <p className="form-error" role="alert">{error}</p>}<div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose} data-testid="button-cancel-person">Cancel</button><button className="button button-primary" disabled={pending || !firstName.trim() || !lastName.trim()} data-testid="button-save-person">{pending ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}{person ? 'Save changes' : 'Add person'}</button></div>
    </form></Modal>;
}

function CredentialModal({ personId, onClose }: { personId: number; onClose: () => void }) {
  const create = useCreateCredential(); const upload = useUploadCredentialFile(); const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const automaticTitle = useRef('');
  const automaticIssueDate = useRef('');
  const [title, setTitle] = useState(''); const [issuedDate, setIssuedDate] = useState('');
  const [validForYears, setValidForYears] = useState('');
  const [fileName, setFileName] = useState(''); const [recognitionNotice, setRecognitionNotice] = useState('');
  const [candidateTitle, setCandidateTitle] = useState(''); const [candidateDate, setCandidateDate] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [reading, setReading] = useState(false);
  const [createdId, setCreatedId] = useState<number | null>(null);
  async function selectFile(file?: File) {
    if (!file) return;
    if (automaticTitle.current && title === automaticTitle.current) setTitle('');
    if (automaticIssueDate.current && issuedDate === automaticIssueDate.current) setIssuedDate('');
    automaticTitle.current = '';
    automaticIssueDate.current = '';
    setCandidateTitle('');
    setCandidateDate('');
    setRecognitionNotice('');
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setError('Choose a PDF document.');
      setFileName('');
      setRecognitionNotice('Only PDF documents can be selected. You can enter the title and issue date manually.');
      return;
    }
    setError('');
    setReading(true);
    setFileName(file.name);
    setRecognitionNotice('Reading the PDF in this browser. Scanned files may take longer while OCR checks the page; the PDF is not uploaded until you save.');
    try {
      const found = await extractCredentialDetailsFromPdf(file);
      if (found.title) {
        setTitle(found.title);
        setCandidateTitle(found.title);
        automaticTitle.current = found.title;
      }
      if (found.issueDate) {
        setIssuedDate(found.issueDate);
        setCandidateDate(found.issueDate);
        automaticIssueDate.current = found.issueDate;
      }
      if (found.ocrUnavailable) {
        setRecognitionNotice('Browser text recognition could not finish. Any suggested values are shown below; enter or correct the title and issue date manually as needed.');
      } else if (found.title && found.issueDate) {
        setRecognitionNotice('Suggested values were found in the PDF. Check or correct both fields above before saving. Set the validity period yourself.');
      } else if (found.title || found.issueDate) {
        setRecognitionNotice('Some details were recognized. Review the suggested value and enter any missing title or issue date manually. Set the validity period yourself.');
      } else {
        setRecognitionNotice('No title or issue date was recognized. Enter both manually; this does not prevent saving the credential.');
      }
    } catch {
      setRecognitionNotice('The PDF could not be read automatically. Enter the title and issue date manually; this does not prevent saving.');
    } finally {
      setReading(false);
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault(); setError(''); setWorking(true);
    const selected = inputRef.current?.files?.[0];
    if (createdId) {
      if (!selected) { setError('Choose the PDF you want to attach, then retry.'); setWorking(false); return; }
      upload.mutate({ id: createdId, data: selected }, {
        onSuccess: async () => {
          await qc.invalidateQueries({ queryKey: getListCredentialsQueryKey(personId) });
          await qc.invalidateQueries({ queryKey: getListCredentialFileHistoryQueryKey(personId) });
          await qc.invalidateQueries({ queryKey: getGetPersonQueryKey(personId) });
          await qc.invalidateQueries({ queryKey: getListPeopleQueryKey() });
          await qc.invalidateQueries({ queryKey: getGetOverviewQueryKey() });
          onClose();
        },
        onError: () => { setError('The PDF could not be uploaded. Choose it again and retry.'); setWorking(false); },
      });
      return;
    }
    if (!selected) { setError('Choose the credential PDF before saving.'); setWorking(false); return; }
    const data: CredentialInput = { title: title.trim(), issuedDate, validForYears: Number(validForYears) };
    create.mutate({ id: personId, data }, {
      onSuccess: async (credential) => {
        setCreatedId(credential.id);
        try {
          if (selected) await upload.mutateAsync({ id: credential.id, data: selected });
          await qc.invalidateQueries({ queryKey: getListCredentialsQueryKey(personId) });
          await qc.invalidateQueries({ queryKey: getListCredentialFileHistoryQueryKey(personId) });
          await qc.invalidateQueries({ queryKey: getGetPersonQueryKey(personId) });
          await qc.invalidateQueries({ queryKey: getListPeopleQueryKey() });
          await qc.invalidateQueries({ queryKey: getGetOverviewQueryKey() });
          onClose();
        } catch { setError('The credential is saved, but its PDF upload failed. Choose the PDF again and retry.'); setWorking(false); }
      },
      onError: () => { setError('Unable to save this credential. Please check the details and try again.'); setWorking(false); },
    });
  }
  return <Modal title="Add a qualification" eyebrow="NEW CREDENTIAL RECORD" onClose={onClose} testId="dialog-credential">
    <form className="modal-form" onSubmit={submit} aria-busy={reading}><div className="field"><label htmlFor="credentialTitle">Qualification title</label><input id="credentialTitle" required disabled={reading} value={title} onChange={(e) => { setTitle(e.target.value); automaticTitle.current = ''; }} placeholder="e.g. First Aid at Work" data-testid="input-credential-title" /></div>
      <div className="form-grid date-validity"><div className="field"><label htmlFor="issuedDate">Issue date</label><input id="issuedDate" required disabled={reading} type="date" value={issuedDate} onChange={(e) => { setIssuedDate(e.target.value); automaticIssueDate.current = ''; }} data-testid="input-issued-date" /></div><div className="field"><label htmlFor="validForYears">Valid for <span>ADMIN ENTERS</span></label><div className="unit-input"><input id="validForYears" required type="number" min=".1" max="100" step=".1" value={validForYears} onChange={(e) => setValidForYears(e.target.value)} placeholder="Enter years" data-testid="input-validity-years" /><span>years</span></div></div></div>
      <div className="field"><label>Qualification PDF <span>REQUIRED</span></label><button type="button" className={`upload-zone ${fileName ? 'upload-selected' : ''}`} disabled={reading} onClick={() => inputRef.current?.click()} data-testid="button-choose-pdf"><span className="upload-icon">{fileName ? <FileText size={20} /> : <Upload size={20} />}</span><span><b>{fileName || 'Choose a PDF to attach'}</b><small>{reading ? 'Reading title and issue date in this browser' : fileName ? 'PDF selected · it stays in this browser until upload' : 'PDF only · title and issue date read in this browser'}</small></span><ChevronDown size={16} /></button><input ref={inputRef} type="file" accept="application/pdf,.pdf" className="visually-hidden" disabled={reading} onChange={(e) => { void selectFile(e.target.files?.[0]); }} data-testid="input-credential-pdf" /></div>
      {recognitionNotice && <div className="date-confirmation recognition-confirmation" role="status" data-testid="text-date-assistance"><div className="date-confirm-icon"><CalendarDays size={16} /></div><div><strong>{candidateTitle || candidateDate ? 'Review recognized details' : 'Manual entry is available'}</strong><p>{recognitionNotice}</p>{(candidateTitle || candidateDate) && <ul className="recognition-suggestions">{candidateTitle && <li>Suggested title: <b>{candidateTitle}</b></li>}{candidateDate && <li>Suggested issue date: <b>{candidateDate}</b></li>}</ul>}<small>Correct the title and date above as needed. Validity is always entered by the administrator.</small></div></div>}
      {error && <p className="form-error" role="alert" data-testid="text-credential-error">{error}</p>}
       <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose} data-testid="button-cancel-credential">Cancel</button><button className="button button-primary" disabled={working || reading || (!createdId && (!title.trim() || !issuedDate || !validForYears || !fileName))} data-testid="button-save-credential">{working || reading ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}{reading ? 'Reading PDF' : createdId ? 'Retry PDF upload' : 'Save credential'}</button></div>
    </form></Modal>;
}

function CredentialFile({ credential }: { credential: Credential }) {
  const [enabled, setEnabled] = useState(false);
  const [missing, setMissing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const openedWindow = useRef<Window | null>(null);
  const file = useGetCredentialFile(credential.id, { query: { enabled, queryKey: getGetCredentialFileQueryKey(credential.id), retry: false } });
  const upload = useUploadCredentialFile();
  const remove = useDeleteCredentialFile();
  const qc = useQueryClient();
  useEffect(() => {
    if (enabled && file.data && !file.isFetching) {
      const url = URL.createObjectURL(file.data);
      if (openedWindow.current && !openedWindow.current.closed) openedWindow.current.location.href = url;
      else {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = credential.fileName || 'qualification.pdf';
        anchor.click();
      }
      openedWindow.current = null;
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setEnabled(false);
    } else if (enabled && file.isError && !file.isFetching) {
      const status = file.error && typeof file.error === 'object' && 'status' in file.error
        ? (file.error as { status?: number }).status
        : undefined;
      if (openedWindow.current && !openedWindow.current.closed) openedWindow.current.close();
      openedWindow.current = null;
      setEnabled(false);
      if (status === 404) {
        setMissing(true);
        toast({ title: 'Credential PDF is missing', description: 'Attach the PDF again to restore this profile.', variant: 'destructive' });
      } else {
        toast({ title: 'Credential PDF could not be opened', description: 'Please try again. If the problem continues, attach the PDF again.', variant: 'destructive' });
      }
    }
  }, [enabled, file.data, file.error, file.isError, file.isFetching, credential.fileName]);

  function openFile() {
    if (file.data) {
      const url = URL.createObjectURL(file.data);
      const tab = window.open(url, '_blank');
      if (tab) tab.opener = null;
      else {
        const anchor = document.createElement('a'); anchor.href = url; anchor.download = credential.fileName || 'qualification.pdf'; anchor.click();
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } else {
      openedWindow.current = window.open('about:blank', '_blank');
      if (openedWindow.current) openedWindow.current.opener = null;
      setEnabled(true); void file.refetch();
    }
  }

  function uploadPdf(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    event.target.value = '';
    if (!selected) return;
    if (selected.type !== 'application/pdf' && !selected.name.toLowerCase().endsWith('.pdf')) {
      toast({ title: 'Choose a PDF document', description: 'Only PDF files can be attached.', variant: 'destructive' });
      return;
    }
    upload.mutate({ id: credential.id, data: selected }, {
      onSuccess: () => {
        setMissing(false);
        qc.removeQueries({ queryKey: getGetCredentialFileQueryKey(credential.id), exact: true });
        qc.invalidateQueries({ queryKey: getListCredentialsQueryKey(credential.personId) });
        qc.invalidateQueries({ queryKey: getListCredentialFileHistoryQueryKey(credential.personId) });
        qc.invalidateQueries({ queryKey: getGetPersonQueryKey(credential.personId) });
        toast({ title: 'Credential PDF updated', description: 'The replacement file is ready to open.' });
      },
      onError: () => toast({ title: 'PDF upload failed', description: 'Please try attaching the file again.', variant: 'destructive' }),
    });
  }

  function removePdf() {
    if (!window.confirm(`Remove the PDF attached to “${credential.title}”? The change will remain in file history.`)) return;
    remove.mutate({ id: credential.id }, {
      onSuccess: () => {
        setMissing(false);
        qc.removeQueries({ queryKey: getGetCredentialFileQueryKey(credential.id), exact: true });
        qc.invalidateQueries({ queryKey: getListCredentialsQueryKey(credential.personId) });
        qc.invalidateQueries({ queryKey: getListCredentialFileHistoryQueryKey(credential.personId) });
        toast({ title: 'Credential PDF removed', description: 'The change is recorded in file history.' });
      },
      onError: () => toast({ title: 'PDF could not be removed', description: 'Please try again.', variant: 'destructive' }),
    });
  }

  const fileInput = <input ref={inputRef} className="visually-hidden" type="file" accept="application/pdf,.pdf" data-testid={`input-attach-pdf-${credential.id}`} onChange={uploadPdf} />;
  if (!credential.fileName || missing) {
    return <>{fileInput}<button type="button" onClick={() => inputRef.current?.click()} disabled={upload.isPending} className="file-link" data-testid={`button-attach-pdf-${credential.id}`}>{upload.isPending ? <LoaderCircle className="spin" size={15} /> : <Upload size={15} />}<span>{upload.isPending ? 'Uploading PDF' : missing ? 'Reattach PDF' : 'Attach PDF'}</span><ArrowRight size={14} /></button></>;
  }
  const busy = file.isFetching || upload.isPending || remove.isPending;
  return <>{fileInput}<button type="button" onClick={openFile} disabled={busy} className="file-link" data-testid={`button-open-pdf-${credential.id}`}>{file.isFetching ? <LoaderCircle className="spin" size={15} /> : <FileText size={15} />}<span>{credential.fileName || 'View PDF'}</span><ArrowRight size={14} /></button><button type="button" onClick={() => inputRef.current?.click()} disabled={busy} className="file-link" aria-label={`Replace PDF for ${credential.title}`} data-testid={`button-replace-pdf-${credential.id}`}>{upload.isPending ? <LoaderCircle className="spin" size={15} /> : <Upload size={15} />}<span>{upload.isPending ? 'Replacing PDF' : 'Replace PDF'}</span></button><button type="button" onClick={removePdf} disabled={busy} className="file-remove" aria-label={`Remove PDF for ${credential.title}`} data-testid={`button-remove-pdf-${credential.id}`}>{remove.isPending ? <LoaderCircle className="spin" size={14} /> : <X size={14} />}{remove.isPending ? 'Removing' : 'Remove PDF'}</button></>;
}

function PeoplePage() {
  const people = useListPeople(); const overview = useGetOverview(); const exportPdfs = useExportCredentialPdfs();
  const [search, setSearch] = useState(''); const [filter, setFilter] = useState('all'); const [showAdd, setShowAdd] = useState(false);
  const [selectedPeople, setSelectedPeople] = useState<Set<number>>(() => new Set());
  const selectVisibleRef = useRef<HTMLInputElement>(null);
  const allPeople = people.data ?? [];
  const filtered = allPeople.filter((person) => {
    const haystack = `${person.firstName} ${person.lastName} ${person.email ?? ''} ${person.position ?? ''}`.toLowerCase();
    return haystack.includes(search.toLowerCase()) && (filter === 'all' || person.status === filter || (filter === 'none' && person.status === 'none'));
  });
  const selectedVisibleCount = filtered.filter((person) => selectedPeople.has(person.id)).length;
  const allVisibleSelected = filtered.length > 0 && selectedVisibleCount === filtered.length;
  useEffect(() => {
    if (selectVisibleRef.current) selectVisibleRef.current.indeterminate = selectedVisibleCount > 0 && !allVisibleSelected;
  }, [selectedVisibleCount, allVisibleSelected]);

  function selectVisiblePeople(checked: boolean) {
    const next = new Set(selectedPeople);
    if (checked) {
      for (const person of filtered) next.add(person.id);
      if (next.size > MAX_EXPORT_PEOPLE) {
        toast({ title: 'Selection limit reached', description: `Export up to ${MAX_EXPORT_PEOPLE} people at a time.`, variant: 'destructive' });
        return;
      }
    } else {
      for (const person of filtered) next.delete(person.id);
    }
    setSelectedPeople(next);
  }

  function togglePersonSelection(personId: number) {
    const next = new Set(selectedPeople);
    if (next.has(personId)) next.delete(personId);
    else if (next.size >= MAX_EXPORT_PEOPLE) {
      toast({ title: 'Selection limit reached', description: `Export up to ${MAX_EXPORT_PEOPLE} people at a time.`, variant: 'destructive' });
      return;
    } else next.add(personId);
    setSelectedPeople(next);
  }

  async function exportSelectedPdfs() {
    if (!selectedPeople.size || exportPdfs.isPending) return;
    try {
      const blob = await exportPdfs.mutateAsync({ data: { personIds: [...selectedPeople] } });
      if (!blob.size) throw new Error('The export did not contain any PDFs.');
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'credential-pdfs.zip';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      const exportedCount = selectedPeople.size;
      setSelectedPeople(new Set());
      toast({ title: 'Credential PDFs exported', description: `Downloaded one combined PDF for ${exportedCount} selected ${exportedCount === 1 ? 'person' : 'people'}.` });
    } catch (error: unknown) {
      const data = error && typeof error === 'object' && 'data' in error ? (error as { data?: unknown }).data : null;
      const message = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : 'The selected PDFs could not be exported. Check the files and try again.';
      toast({ title: 'PDF export unavailable', description: message, variant: 'destructive' });
    }
  }

  return <RecordShell><div className="page-enter">
    <div className="page-heading"><div><span className="eyebrow">PEOPLE REGISTER <span className="eyebrow-dot">/</span> OVERVIEW</span><h1>People & credentials</h1><p className="page-subtitle">One reliable view of who holds what — and when it needs renewing.</p></div><button className="button button-primary add-person-button" onClick={() => setShowAdd(true)} data-testid="button-add-person"><Plus size={17} />Add person</button></div>
    {overview.isError && !overview.data ? <ErrorPanel message="We couldn't load the status totals." retry={() => void overview.refetch()} /> : <div className="overview-strip" data-testid="overview-totals">
      <div className="overview-intro"><span className="overview-kicker">REGISTER AT A GLANCE</span><span><b>{overview.data?.people ?? '—'}</b> people · <b>{overview.data?.credentials ?? '—'}</b> qualifications</span></div>
      <div className="metrics-grid"><Metric label="Valid" value={overview.data?.valid ?? 0} kind="valid" icon={BadgeCheck} selected={filter === 'valid'} onClick={() => setFilter(filter === 'valid' ? 'all' : 'valid')} /><Metric label="Nearing expiry" value={overview.data?.expiring ?? 0} kind="expiring" icon={Clock3} selected={filter === 'expiring'} onClick={() => setFilter(filter === 'expiring' ? 'all' : 'expiring')} /><Metric label="Expired" value={overview.data?.expired ?? 0} kind="expired" icon={AlertTriangle} selected={filter === 'expired'} onClick={() => setFilter(filter === 'expired' ? 'all' : 'expired')} /></div>
    </div>}
     <section className="people-section"><header className="section-toolbar"><div><span className="eyebrow">THE REGISTER</span><h2>People <span className="count-badge">{people.data?.length ?? 0}</span></h2></div><div className="toolbar-tools"><label className="search-box"><Search size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a person" aria-label="Find a person" data-testid="input-search-people" />{search && <button onClick={() => setSearch('')} aria-label="Clear search" data-testid="button-clear-search"><X size={14} /></button>}</label><label className="select-wrap"><select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter people" data-testid="select-status-filter"><option value="all">All records</option><option value="valid">Valid</option><option value="expiring">Nearing expiry</option><option value="expired">Expired</option><option value="none">No credentials</option></select><ChevronDown size={14} /></label></div></header>
       <div className="export-toolbar" role="group" aria-label="Export selected credential PDFs">
          <div className="export-selection-copy"><strong>{selectedPeople.size ? `${selectedPeople.size} ${selectedPeople.size === 1 ? 'person' : 'people'} selected` : 'Select people to export their PDFs'}</strong><small>Choose up to {MAX_EXPORT_PEOPLE} people per ZIP.</small><small>Merging may invalidate digital signatures; originals stay in profiles.</small></div>
         <div className="export-selection-actions">
           {selectedPeople.size > 0 && <button className="button button-quiet" onClick={() => setSelectedPeople(new Set())} disabled={exportPdfs.isPending} data-testid="button-clear-export-selection">Clear selection</button>}
           <button className="button button-primary" onClick={() => void exportSelectedPdfs()} disabled={!selectedPeople.size || exportPdfs.isPending} data-testid="button-export-selected-pdfs">{exportPdfs.isPending ? <LoaderCircle size={15} className="spin" /> : <Download size={15} />}{exportPdfs.isPending ? 'Preparing ZIP' : 'Export PDFs'}</button>
         </div>
       </div>
       {people.isLoading ? <LoadingRows /> : people.isError ? <ErrorPanel message="We couldn't load the people register." retry={() => void people.refetch()} /> : filtered.length === 0 ? <div className="empty-state" data-testid="empty-people"><div className="empty-seal"><UsersRound size={22} /></div><h3>{allPeople.length === 0 ? 'The register is ready.' : 'No matching records.'}</h3><p>{allPeople.length === 0 ? 'Add a person to start keeping qualifications in one dependable place.' : 'Try a different name or status filter.'}</p>{allPeople.length === 0 && <button className="button button-primary" onClick={() => setShowAdd(true)} data-testid="button-empty-add-person"><Plus size={16} />Add first person</button>}</div> : <div className="people-table-wrap"><table className="people-table"><thead><tr><th className="select-col"><input ref={selectVisibleRef} type="checkbox" checked={allVisibleSelected} onChange={(event) => selectVisiblePeople(event.target.checked)} aria-label="Select all visible people for PDF export" disabled={!filtered.length || exportPdfs.isPending} data-testid="checkbox-export-visible" /></th><th>PERSON</th><th>POSITION</th><th>QUALIFICATIONS</th><th>STATUS</th><th>NEXT EXPIRY</th><th><span className="sr-only">Open profile</span></th></tr></thead><tbody>
        {filtered.map((person) => <tr key={person.id} data-testid={`row-person-${person.id}`}><td className="select-col"><input type="checkbox" checked={selectedPeople.has(person.id)} onChange={() => togglePersonSelection(person.id)} disabled={exportPdfs.isPending} aria-label={`Select ${person.firstName} ${person.lastName} for PDF export`} data-testid={`checkbox-export-person-${person.id}`} /></td><td><Link href={`/people/${person.id}`} className="person-cell" data-testid={`link-profile-${person.id}`}><Avatar person={person} /><span><b>{person.firstName} {person.lastName}</b><small>{person.email || 'No email recorded'}</small></span></Link></td><td><span className="position-cell">{person.position || '—'}</span></td><td><span className="credential-count"><FileBadge size={15} />{person.credentialCount}</span></td><td><StatusPill status={person.status} /></td><td><span className="date-cell">{person.soonestExpiry ? formatDate(person.soonestExpiry) : '—'}</span></td><td><Link href={`/people/${person.id}`} className="row-arrow" aria-label={`Open ${person.firstName} ${person.lastName}`} data-testid={`button-open-person-${person.id}`}><ArrowRight size={16} /></Link></td></tr>)}
       </tbody></table></div>}
      {people.data && filtered.length > 0 && <div className="table-foot"><span>Showing <b>{filtered.length}</b> of <b>{allPeople.length}</b> people</span><span>STATUS REVIEW THRESHOLD <b>70% OF VALIDITY</b></span></div>}
    </section>
  </div>{showAdd && <PersonModal onClose={() => setShowAdd(false)} />}</RecordShell>;
}

function formatDate(value?: string | null) {
  if (!value) return '—';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

function formatTimestamp(value: Date | string) {
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return 'Time unavailable';
  return new Intl.DateTimeFormat('en', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  }).format(date);
}

function CredentialFileHistory({ personId }: { personId: number }) {
  const history = useListCredentialFileHistory(personId, {
    query: { queryKey: getListCredentialFileHistoryQueryKey(personId), enabled: Number.isFinite(personId) && personId > 0 },
  });
  const actionLabel: Record<CredentialFileHistoryEntry['action'], string> = {
    added: 'PDF added',
    replaced: 'PDF replaced',
    removed: 'PDF removed',
  };
  return <section className="credentials-section file-history-section" aria-labelledby="file-history-title" data-testid="section-credential-file-history">
    <header className="section-toolbar credential-toolbar"><div><span className="eyebrow">CHANGE RECORD</span><h2 id="file-history-title">PDF file history <span className="count-badge">{history.data?.length ?? 0}</span></h2></div></header>
    {history.isLoading ? <LoadingRows /> : history.isError ? <ErrorPanel message="We couldn't load this profile's PDF history." retry={() => void history.refetch()} /> : !history.data?.length
      ? <div className="history-empty">PDF additions, replacements, and removals will appear here with their timestamps.</div>
      : <ol className="file-history-list" data-testid="list-credential-file-history">
        {history.data.map((entry) => <li className={`file-history-entry history-${entry.action}`} key={entry.id} data-testid={`history-entry-${entry.id}`}>
          <span className="history-mark"><Clock3 size={15} /></span>
          <div className="history-copy"><strong>{actionLabel[entry.action]} · {entry.credentialTitle}</strong><span>{entry.fileName}</span></div>
          <time dateTime={String(entry.changedAt)}>{formatTimestamp(entry.changedAt)}</time>
        </li>)}
      </ol>}
  </section>;
}

function PersonPage() {
  const params = useParams<{ id: string }>(); const id = Number(params.id);
  const personQuery = useGetPerson(id, { query: { queryKey: getGetPersonQueryKey(id), enabled: Number.isFinite(id) && id > 0 } });
  const creds = useListCredentials(id, { query: { queryKey: getListCredentialsQueryKey(id), enabled: Number.isFinite(id) && id > 0 } });
  const delPerson = useDeletePerson(); const delCredential = useDeleteCredential(); const reorderCredentials = useReorderPersonCredentials(); const qc = useQueryClient(); const [, navigate] = useLocation();
  const [edit, setEdit] = useState(false); const [addCred, setAddCred] = useState(false);
  const [movingCredentialId, setMovingCredentialId] = useState<number | null>(null);
  const person = personQuery.data;
  function deletePerson() {
    if (!person || !window.confirm(`Delete ${person.firstName} ${person.lastName} and all their credential records?`)) return;
    delPerson.mutate({ id }, { onSuccess: () => { qc.invalidateQueries({ queryKey: getListPeopleQueryKey() }); qc.invalidateQueries({ queryKey: getGetOverviewQueryKey() }); navigate('/'); } });
  }
  function deleteCredential(credential: Credential) {
    if (!window.confirm(`Delete “${credential.title}” and its attached PDF?`)) return;
    delCredential.mutate({ id: credential.id }, { onSuccess: () => { qc.invalidateQueries({ queryKey: getListCredentialsQueryKey(id) }); qc.invalidateQueries({ queryKey: getListCredentialFileHistoryQueryKey(id) }); qc.invalidateQueries({ queryKey: getGetPersonQueryKey(id) }); qc.invalidateQueries({ queryKey: getListPeopleQueryKey() }); qc.invalidateQueries({ queryKey: getGetOverviewQueryKey() }); } });
  }
  function moveCredential(index: number, direction: -1 | 1) {
    const current = creds.data;
    const targetIndex = index + direction;
    if (!current || targetIndex < 0 || targetIndex >= current.length || reorderCredentials.isPending) return;
    const credentialIds = current.map((credential) => credential.id);
    [credentialIds[index], credentialIds[targetIndex]] = [credentialIds[targetIndex], credentialIds[index]];
    setMovingCredentialId(current[index]?.id ?? null);
    reorderCredentials.mutate({ id, data: { credentialIds } }, {
      onSuccess: () => {
        setMovingCredentialId(null);
        qc.invalidateQueries({ queryKey: getListCredentialsQueryKey(id) });
        toast({ title: 'Credential order saved', description: 'PDF exports use this same order.' });
      },
      onError: () => {
        setMovingCredentialId(null);
        qc.invalidateQueries({ queryKey: getListCredentialsQueryKey(id) });
        toast({ title: 'Credential order could not be saved', description: 'Please try again.', variant: 'destructive' });
      },
    });
  }
  return <RecordShell><div className="page-enter">
    <Link href="/" className="back-link" data-testid="link-back-to-people"><ArrowLeft size={15} />All people</Link>
    {personQuery.isLoading ? <div className="profile-loading"><div className="profile-skeleton" /><div className="loading-list"><div className="skeleton-row" /><div className="skeleton-row" /></div></div>
    : personQuery.isError ? <ErrorPanel message="This profile could not be found or loaded." retry={() => void personQuery.refetch()} />
    : person ? <>
      <header className="profile-header"><div className="profile-person"><Avatar person={person} size="large" /><div><span className="eyebrow">PERSON PROFILE <span className="eyebrow-dot">/</span> #{String(person.id).padStart(4, '0')}</span><h1>{person.firstName} {person.lastName}</h1><div className="profile-meta">{person.position && <span><BriefcaseBusiness size={14} />{person.position}</span>}{person.email && <span><Mail size={14} />{person.email}</span>}</div></div></div><div className="profile-actions"><button className="button button-quiet" onClick={() => setEdit(true)} data-testid="button-edit-person">Edit profile</button><button className="icon-button danger-icon" aria-label="Delete person" onClick={deletePerson} disabled={delPerson.isPending} data-testid="button-delete-person"><Trash2 size={17} /></button></div></header>
      <div className="profile-summary"><div><span>RECORD STATUS</span><StatusPill status={person.status} /></div><div><span>QUALIFICATIONS</span><b>{person.credentialCount}</b></div><div><span>SOONEST EXPIRY</span><b>{formatDate(person.soonestExpiry)}</b></div><div className="threshold-summary"><span>REVIEW POINT</span><b>70% <small>of validity</small></b></div></div>
      <section className="credentials-section"><header className="section-toolbar credential-toolbar"><div><span className="eyebrow">QUALIFICATION FILE</span><h2>Credentials <span className="count-badge">{creds.data?.length ?? 0}</span></h2></div><button className="button button-primary" onClick={() => setAddCred(true)} data-testid="button-add-credential"><Plus size={16} />Add credential</button></header>
        {creds.isLoading ? <LoadingRows /> : creds.isError ? <ErrorPanel message="We couldn't load this person's qualifications." retry={() => void creds.refetch()} /> : !creds.data?.length ? <div className="empty-state credential-empty" data-testid="empty-credentials"><div className="empty-seal"><FileBadge size={22} /></div><h3>No qualifications on file.</h3><p>Keep the issue date, validity period and PDF together for a clear record.</p><button className="button button-primary" onClick={() => setAddCred(true)} data-testid="button-empty-add-credential"><Plus size={16} />Add a qualification</button></div> : <div className="credential-list" data-testid="list-credentials">
           {creds.data.map((credential, index) => <article className="credential-card" key={credential.id} data-testid={`card-credential-${credential.id}`}><div className="credential-symbol"><FileBadge size={20} /></div><div className="credential-main"><div className="credential-title-line"><h3>{credential.title}</h3><StatusPill status={credential.status} />{creds.data.length > 1 && <div className="credential-order-controls" role="group" aria-label={`Order ${credential.title}`}><span className="credential-order-position" data-testid={`text-credential-order-${credential.id}`}>{String(index + 1).padStart(2, '0')}</span><button type="button" className="icon-button credential-order-button" onClick={() => moveCredential(index, -1)} disabled={reorderCredentials.isPending || index === 0} aria-label={`Move ${credential.title} earlier`} data-testid={`button-move-credential-up-${credential.id}`}>{movingCredentialId === credential.id && reorderCredentials.isPending ? <LoaderCircle size={14} className="spin" /> : <ArrowUp size={14} />}</button><button type="button" className="icon-button credential-order-button" onClick={() => moveCredential(index, 1)} disabled={reorderCredentials.isPending || index === creds.data.length - 1} aria-label={`Move ${credential.title} later`} data-testid={`button-move-credential-down-${credential.id}`}><ArrowDown size={14} /></button></div>}</div><div className="credential-dates"><span><small>ISSUED</small><b>{formatDate(credential.issuedDate)}</b></span><span className="date-divider" /><span><small>VALID FOR</small><b>{credential.validForYears} {credential.validForYears === 1 ? 'year' : 'years'}</b></span><span className="date-divider" /><span><small>EXPIRES</small><b className={credential.status === 'expired' ? 'expired-date' : ''}>{formatDate(credential.expiresOn)}</b></span></div></div><div className="credential-controls"><CredentialFile credential={credential} /><button className="icon-button danger-icon" onClick={() => deleteCredential(credential)} disabled={delCredential.isPending} aria-label={`Delete ${credential.title}`} data-testid={`button-delete-credential-${credential.id}`}><Trash2 size={16} /></button></div></article>)}
        </div>}
      </section>
      <CredentialFileHistory personId={id} />
    </> : null}
  </div>{edit && person && <PersonModal person={person} onClose={() => setEdit(false)} />}{addCred && <CredentialModal personId={id} onClose={() => setAddCred(false)} />}</RecordShell>;
}

function formatDeliveryDate(value: string | null | undefined) {
  if (!value) return 'Not sent yet';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(parsed);
}

function DeliveryState({ delivery }: { delivery: EmailReminderDelivery }) {
  const stateLabel = delivery.state === 'sent' ? 'Sent' : delivery.state === 'sending' ? 'Sending' : 'Failed';
  return <span className={`delivery-state delivery-${delivery.state}`} data-testid={`status-delivery-${delivery.id}`}>
    {delivery.state === 'sent' ? <CircleCheck size={14} /> : delivery.state === 'failed' ? <CircleX size={14} /> : <Clock3 size={14} />}
    {stateLabel}
  </span>;
}

function formatReminderRunSummary(result: EmailReminderRunResult) {
  const checkedLabel = result.considered === 1 ? 'due credential checked' : 'due credentials checked';
  return [
    `${result.considered} ${checkedLabel}`,
    `${result.sent} sent`,
    `${result.failed} failed`,
    `${result.skippedWithoutEmail} skipped without an email address`,
    `${result.skippedAlreadyHandled} already handled`,
  ].join(' · ');
}

function EmailSettingsPage() {
  const settings = useGetEmailSettings();
  const deliveries = useListEmailReminderDeliveries();
  const update = useUpdateEmailSettings();
  const manualRun = useRunEmailReminderCheck();
  const qc = useQueryClient();
  const [form, setForm] = useState<EmailTemplateSettingsInput>({
    expiringSubject: '', expiringBody: '', expiredSubject: '', expiredBody: '',
  });
  const [saveError, setSaveError] = useState('');
  const [confirmManualRun, setConfirmManualRun] = useState(false);
  const [manualRunError, setManualRunError] = useState('');
  const [manualRunResult, setManualRunResult] = useState<EmailReminderRunResult | null>(null);
  useEffect(() => {
    if (!settings.data) return;
    setForm({
      expiringSubject: settings.data.expiringSubject,
      expiringBody: settings.data.expiringBody,
      expiredSubject: settings.data.expiredSubject,
      expiredBody: settings.data.expiredBody,
    });
  }, [settings.data]);

  const isDirty = !!settings.data && (
    form.expiringSubject !== settings.data.expiringSubject ||
    form.expiringBody !== settings.data.expiringBody ||
    form.expiredSubject !== settings.data.expiredSubject ||
    form.expiredBody !== settings.data.expiredBody
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaveError('');
    update.mutate({ data: form }, {
      onSuccess: async () => {
        await qc.invalidateQueries({ queryKey: getGetEmailSettingsQueryKey() });
      },
      onError: () => setSaveError('The reminder templates could not be saved. Please try again.'),
    });
  }

  function openManualRunConfirmation() {
    setManualRunError('');
    setManualRunResult(null);
    setConfirmManualRun(true);
  }

  function runManualCheck() {
    setManualRunError('');
    manualRun.mutate(undefined, {
      onSuccess: async (result) => {
        setConfirmManualRun(false);
        if (!result.smtpConfigured) {
          setManualRunError('SMTP is not configured. No reminder emails were sent.');
          return;
        }
        setManualRunResult(result);
        await qc.invalidateQueries({ queryKey: getListEmailReminderDeliveriesQueryKey() });
      },
      onError: () => setManualRunError('The reminder check could not finish. Please try again.'),
    });
  }

  function fieldChange(field: keyof EmailTemplateSettingsInput, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  return <RecordShell><div className="email-settings-page page-enter">
    <header className="page-heading email-page-heading">
      <div><span className="eyebrow">SYSTEM SETTINGS <span className="eyebrow-dot">/</span> REMINDERS</span><h1>Email reminders</h1><p className="page-subtitle">Review delivery readiness and keep qualification expiry messages clear.</p></div>
    </header>

    {settings.isLoading ? <section className="email-panel email-loading" aria-label="Loading email settings" data-testid="loading-email-settings">
      <div className="email-skeleton-heading" /><div className="email-skeleton-row" /><div className="email-skeleton-row" />
    </section> : settings.isError ? <section className="email-panel">
      <ErrorPanel message="Email settings could not be loaded." retry={() => void settings.refetch()} />
    </section> : settings.data && <>
      <section className="service-status-grid" aria-label="Email service status">
        <article className="service-status-card" data-testid="status-smtp">
          <span className="service-icon"><Server size={18} /></span>
          <div className="service-status-copy"><span className="eyebrow">OUTGOING MAIL</span><h2>SMTP connection</h2><p>{settings.data.smtpConfigured ? 'Mail server details are configured.' : 'Mail server details are not configured.'}</p></div>
          <span className={`readiness-tag ${settings.data.smtpConfigured ? 'readiness-ready' : 'readiness-attention'}`}><i />{settings.data.smtpConfigured ? 'Configured' : 'Not configured'}</span>
        </article>
        <article className="service-status-card" data-testid="status-scheduler">
          <span className="service-icon service-icon-gold"><Clock3 size={18} /></span>
          <div className="service-status-copy"><span className="eyebrow">AUTOMATION</span><h2>Reminder scheduler</h2><p>{settings.data.schedulerEnabled ? 'Scheduled checks are enabled.' : 'Scheduled checks are currently disabled.'}</p></div>
          <span className={`readiness-tag ${settings.data.schedulerEnabled ? 'readiness-ready' : 'readiness-attention'}`}><i />{settings.data.schedulerEnabled ? 'Enabled' : 'Disabled'}</span>
        </article>
      </section>
      <aside className="email-setup-note" data-testid="note-email-setup">
        <strong>Unraid setup</strong>
        <p>Set SMTP_HOST, SMTP_PORT, SMTP_FROM, and SMTP_SECURE in the stack's .env file. Add SMTP_USER and SMTP_PASSWORD if your server requires sign-in, then rebuild the stack. Scheduled reminders run in Unraid; Replit Preview does not run the email worker.</p>
      </aside>

      <section className="manual-run-panel" aria-labelledby="manual-run-title" data-testid="panel-manual-reminders">
        <div className="manual-run-copy">
          <span className="eyebrow">ON-DEMAND CHECK</span>
          <h2 id="manual-run-title">Check and send reminders now</h2>
          <p>Review the saved issue dates and validity periods, then send unsent warning or expired notices to people with email addresses.</p>
          {!settings.data.smtpConfigured && <p className="manual-run-unavailable" data-testid="text-manual-run-unavailable">Configure SMTP in Unraid to enable manual sending.</p>}
        </div>
        <button
          className="button button-primary manual-run-button"
          type="button"
          disabled={!settings.data.smtpConfigured || manualRun.isPending}
          onClick={openManualRunConfirmation}
          data-testid="button-open-manual-reminder-check"
        >
          {manualRun.isPending ? <LoaderCircle size={16} className="spin" /> : <Send size={16} />}
          {manualRun.isPending ? 'Checking reminders' : 'Send reminders now'}
        </button>
      </section>
      {manualRunResult && <div className={`manual-run-result ${manualRunResult.failed > 0 ? 'manual-run-result-warning' : ''}`} role={manualRunResult.failed > 0 ? 'alert' : 'status'} data-testid="text-manual-run-result">
        <strong>{manualRunResult.failed > 0 ? 'Reminder check finished with delivery failures' : 'Reminder check finished'}</strong>
        <p>{formatReminderRunSummary(manualRunResult)}</p>
      </div>}
      {manualRunError && !confirmManualRun && <p className="form-error manual-run-error" role="alert" data-testid="text-manual-run-error">{manualRunError}</p>}

      <section className="email-panel template-panel" aria-labelledby="template-title">
        <header className="email-panel-heading">
          <div><span className="eyebrow">MESSAGE CONTENT</span><h2 id="template-title">Expiry reminder templates</h2><p>Keep both messages concise and useful for staff reviewing their qualifications.</p><p className="template-placeholders" data-testid="text-email-placeholders">Plain-text fields: <code>{'{{personName}}'}</code>, <code>{'{{credentialTitle}}'}</code>, and <code>{'{{expiresOn}}'}</code>. The warning template also supports <code>{'{{daysRemaining}}'}</code>.</p></div>
          <span className="template-mark"><Mail size={18} /></span>
        </header>
        <form className="email-template-form" onSubmit={submit} data-testid="form-email-templates">
          <div className="template-block">
            <div className="template-block-title"><span className="template-index">01</span><div><h3>Approaching expiry</h3><p>Sent for qualifications that are nearing their expiry date.</p></div></div>
            <div className="field"><label htmlFor="expiringSubject">Subject</label><input id="expiringSubject" required maxLength={200} value={form.expiringSubject} onChange={(event) => fieldChange('expiringSubject', event.target.value)} data-testid="input-expiring-subject" /></div>
            <div className="field"><label htmlFor="expiringBody">Message</label><textarea id="expiringBody" required maxLength={12000} rows={6} value={form.expiringBody} onChange={(event) => fieldChange('expiringBody', event.target.value)} data-testid="input-expiring-body" /></div>
          </div>
          <div className="template-block">
            <div className="template-block-title"><span className="template-index template-index-expired">02</span><div><h3>Qualification expired</h3><p>Sent when a qualification has reached its expiry date.</p></div></div>
            <div className="field"><label htmlFor="expiredSubject">Subject</label><input id="expiredSubject" required maxLength={200} value={form.expiredSubject} onChange={(event) => fieldChange('expiredSubject', event.target.value)} data-testid="input-expired-subject" /></div>
            <div className="field"><label htmlFor="expiredBody">Message</label><textarea id="expiredBody" required maxLength={12000} rows={6} value={form.expiredBody} onChange={(event) => fieldChange('expiredBody', event.target.value)} data-testid="input-expired-body" /></div>
          </div>
          {saveError && <p className="form-error" role="alert" data-testid="text-email-save-error">{saveError}</p>}
          <footer className="template-actions">
            <span className="template-save-note" data-testid="text-template-save-state">{update.isPending ? 'Saving changes…' : isDirty ? 'Unsaved changes' : 'All changes saved'}</span>
            <button className="button button-primary" type="submit" disabled={update.isPending || !isDirty || !form.expiringSubject.trim() || !form.expiringBody.trim() || !form.expiredSubject.trim() || !form.expiredBody.trim()} data-testid="button-save-email-templates">
              {update.isPending ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}{update.isPending ? 'Saving templates' : 'Save templates'}
            </button>
          </footer>
        </form>
      </section>

      <section className="email-panel delivery-panel" aria-labelledby="delivery-title">
        <header className="email-panel-heading delivery-heading">
          <div><span className="eyebrow">RECENT ACTIVITY</span><h2 id="delivery-title">Delivery attempts <span className="count-badge">{deliveries.data?.length ?? 0}</span></h2><p>Recent reminder messages and their latest delivery state.</p></div>
          <span className="template-mark delivery-mark"><Send size={17} /></span>
        </header>
        {deliveries.isLoading ? <div className="delivery-loading" aria-label="Loading delivery attempts" data-testid="loading-email-deliveries">{[0, 1, 2].map((item) => <div className="delivery-skeleton" key={item}><i /><span /><b /></div>)}</div>
          : deliveries.isError ? <ErrorPanel message="Recent delivery attempts could not be loaded." retry={() => void deliveries.refetch()} />
          : !deliveries.data?.length ? <div className="delivery-empty" data-testid="empty-email-deliveries"><span className="empty-seal"><Mail size={20} /></span><h3>No delivery attempts yet.</h3><p>When reminder emails are processed, their latest status will appear here.</p></div>
          : <div className="delivery-list" data-testid="list-email-deliveries">
            {deliveries.data.map((delivery) => <article className="delivery-row" key={delivery.id} data-testid={`row-email-delivery-${delivery.id}`}>
              <div className={`delivery-stage-icon ${delivery.stage === 'expired' ? 'delivery-stage-expired' : ''}`}><Mail size={17} /></div>
              <div className="delivery-main"><div className="delivery-title-line"><strong>{delivery.credentialTitle}</strong><span className={`stage-label stage-${delivery.stage}`} data-testid={`text-delivery-stage-${delivery.id}`}>{delivery.stage === 'expired' ? 'Expired' : 'Nearing expiry'}</span></div>
                <div className="delivery-person">{delivery.personName}<span>Expires {formatDate(delivery.expiresOn)}</span></div>
                {delivery.lastError && <p className="delivery-error" data-testid={`text-delivery-error-${delivery.id}`}>{delivery.lastError}</p>}
              </div>
              <div className="delivery-meta"><DeliveryState delivery={delivery} /><span>{delivery.attempts} {delivery.attempts === 1 ? 'attempt' : 'attempts'}</span><time dateTime={delivery.sentAt ?? delivery.updatedAt} data-testid={`text-delivery-updated-${delivery.id}`}>{formatDeliveryDate(delivery.sentAt ?? delivery.updatedAt)}</time></div>
            </article>)}
          </div>}
      </section>
    </>}
    {confirmManualRun && <Modal
      title="Send eligible reminders now?"
      eyebrow="MANUAL REMINDER CHECK"
      onClose={() => { if (!manualRun.isPending) setConfirmManualRun(false); }}
      testId="dialog-manual-reminder-check"
    >
      <div className="manual-run-confirmation">
        <p>This checks every saved credential against its current issue date and validity period. People with eligible warning or expired credentials may receive an email now.</p>
        <p>Successfully delivered notices for the same credential and stage will not be sent again. Failed notices can be retried.</p>
        {manualRunError && <p className="form-error" role="alert" data-testid="text-manual-run-confirm-error">{manualRunError}</p>}
        <div className="modal-actions">
          <button className="button button-quiet" type="button" disabled={manualRun.isPending} onClick={() => setConfirmManualRun(false)} data-testid="button-cancel-manual-reminder-check">Cancel</button>
          <button className="button button-primary" type="button" disabled={manualRun.isPending} onClick={runManualCheck} data-testid="button-confirm-manual-reminder-check">
            {manualRun.isPending ? <LoaderCircle size={16} className="spin" /> : <Send size={16} />}
            {manualRun.isPending ? 'Checking reminders' : 'Confirm and send'}
          </button>
        </div>
      </div>
    </Modal>}
  </div></RecordShell>;
}

function ProtectedPeoplePage() { return <AuthGate><PeoplePage /></AuthGate>; }
function ProtectedPersonPage() { return <AuthGate><PersonPage /></AuthGate>; }
function ProtectedEmailSettingsPage() { return <AuthGate><EmailSettingsPage /></AuthGate>; }

function NotFound() {
  return <RecordShell><div className="not-found"><span className="eyebrow">RECORD NOT FOUND</span><h1>This page isn't in the register.</h1><p>Return to the people register to find the profile you need.</p><Link href="/" className="button button-primary" data-testid="link-not-found-home"><ArrowLeft size={16} />Back to people</Link></div></RecordShell>;
}

function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const [path] = useLocation();
  return <ErrorBoundary resetKey={path}>{children}</ErrorBoundary>;
}

function App() {
  return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}><RouteErrorBoundary><Switch>
    <Route path="/login" component={LoginPage} />
    <Route path="/settings/email" component={ProtectedEmailSettingsPage} />
    <Route path="/people/:id" component={ProtectedPersonPage} />
    <Route path="/" component={ProtectedPeoplePage} />
    <Route component={NotFound} />
  </Switch></RouteErrorBoundary></WouterRouter><Toaster /></TooltipProvider></QueryClientProvider>;
}

export default App;
