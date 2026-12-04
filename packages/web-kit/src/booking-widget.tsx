'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { bookingSelection, professionalsForServices } from './booking-selection';
import { maskPhone, parsePhone } from './mask';

interface Service { id: string; name: string; priceCents?: number; priceLabel?: string; durationMinutes?: number }
interface Professional { id: string; name: string; specialty?: string; serviceIds?: readonly string[] }
interface Availability { timezone: string; durationMinutes: number; totalCents: number; slots: { startsAt: string; endsAt: string }[] }
interface OtpChallengeState { challengeId: string; phone: string; maskedPhone: string }
interface VerifiedPhoneState { phone: string; token: string }

const e164Regex = /^\+[1-9]\d{7,14}$/;
const money = (value: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value / 100);

function toIcsUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function escapeIcsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

export function buildBookingIcs(input: { id: string; startsAt: string; durationMinutes: number; services: readonly string[] }): string {
  const start = new Date(input.startsAt);
  const end = new Date(start.getTime() + Math.max(15, input.durationMinutes) * 60_000);
  const summary = input.services.length ? `Barbearia — ${input.services.join(', ')}` : 'Agendamento na barbearia';
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GentryHub//GentryBarber//PT-BR',
    'BEGIN:VEVENT',
    `UID:${escapeIcsText(input.id)}@gentryhub`,
    `DTSTAMP:${toIcsUtc(new Date())}`,
    `DTSTART:${toIcsUtc(start)}`,
    `DTEND:${toIcsUtc(end)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(`Protocolo: ${input.id}`)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

async function readErrorMessage(response: Response, fallback: string): Promise<{ error?: string; message: string }> {
  try {
    const data = await response.json() as { error?: unknown; message?: unknown };
    const code = typeof data.error === 'string' ? data.error : undefined;
    const message = typeof data.message === 'string' && data.message.trim() ? data.message.trim() : fallback;
    return { error: code, message };
  } catch {
    return { message: fallback };
  }
}

const styles = `.booking-widget{font-family:var(--theme-body-font,Arial);background:var(--theme-surface,#fff);color:var(--theme-text,#213b30);padding:clamp(20px,4vw,36px);border:1px solid color-mix(in srgb,currentColor 16%,transparent);border-radius:18px;max-width:900px;margin:auto}.booking-widget *{box-sizing:border-box}.booking-widget h3{font-size:26px;margin:0 0 12px}.booking-widget p{line-height:1.7}.booking-choice-summary{margin:0;align-self:center;font-size:14px}.booking-choice-summary strong{font-size:17px}.booking-fields{display:grid;grid-template-columns:1fr 1fr;gap:18px}.booking-widget label{display:grid;gap:9px;font-size:14px}.booking-widget input,.booking-widget select,.booking-widget button{font:inherit;min-height:46px;padding:12px;border-radius:8px;border:1px solid #bcc7bf;background:var(--theme-background,#f7f7f2);color:inherit;width:100%}.booking-widget button{cursor:pointer}.booking-widget button:disabled{opacity:.6;cursor:default}.booking-widget :focus-visible{outline:3px solid var(--theme-accent,#627d49);outline-offset:3px}.booking-service-fieldset{border:0;padding:0;margin:22px 0}.booking-service-fieldset legend{font-size:15px;font-weight:700;margin-bottom:6px}.booking-service-help{margin:0 0 14px;font-size:13px;opacity:.78}.booking-services{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px}.booking-service-option{position:relative;display:grid!important;grid-template-columns:auto 1fr;align-items:start;gap:12px!important;padding:14px;border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:12px;background:color-mix(in srgb,currentColor 3%,transparent);cursor:pointer}.booking-service-option:hover{border-color:color-mix(in srgb,currentColor 42%,transparent)}.booking-service-option[data-selected=true]{border-color:var(--theme-primary,#214b3b);background:color-mix(in srgb,var(--theme-primary,#214b3b) 10%,transparent)}.booking-service-option input{width:20px;height:20px;min-height:20px;padding:0;margin:2px 0 0;border:1.5px solid currentColor;border-radius:5px;-webkit-appearance:none;appearance:none;background:transparent}.booking-service-option input:checked{border-color:var(--theme-primary,#214b3b);background-color:var(--theme-primary,#214b3b);background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3E%3Cpath d='m5 10 3 3 7-7' fill='none' stroke='white' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")}.booking-service-option strong,.booking-service-option small{display:block;margin:0}.booking-service-option small{margin-top:5px}.booking-bundle{display:flex;justify-content:space-between;gap:20px;align-items:center;margin:18px 0;padding:17px 18px;background:color-mix(in srgb,currentColor 6%,transparent);border-radius:12px}.booking-bundle span{display:block;font-size:13px;opacity:.78}.booking-bundle strong{font-size:18px}.booking-date-control{position:relative;display:block}.booking-date-control input{display:block;min-width:0;height:48px;padding-right:46px;font-size:16px;line-height:1.2;-webkit-appearance:none;appearance:none}.booking-date-control input::-webkit-date-and-time-value{text-align:left}.booking-date-control input::-webkit-calendar-picker-indicator{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}.booking-date-icon{position:absolute;right:14px;top:50%;width:20px;height:20px;transform:translateY(-50%);pointer-events:none}.booking-slots{display:grid;grid-template-columns:repeat(auto-fill,minmax(90px,1fr));gap:10px;margin:20px 0}.booking-widget button[aria-pressed=true],.booking-widget .booking-submit{background:var(--theme-primary,#214b3b);color:var(--theme-background,#fff)}.booking-widget .booking-submit{margin-top:22px;font-weight:700}.booking-feedback{padding:16px;border:1px solid currentColor;border-radius:8px;margin:16px 0}.booking-summary{margin:20px 0;padding:16px;background:color-mix(in srgb,currentColor 5%,transparent);border-radius:10px}.booking-confirmed-services{margin:14px 0;padding-left:20px}.booking-widget small{display:block;margin:10px 0;opacity:.8}.booking-otp-notice{margin-top:16px;padding:14px 16px;border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:12px;background:color-mix(in srgb,currentColor 4%,transparent);font-size:13px;line-height:1.55}.booking-otp-notice strong{display:block;font-size:14px;margin-bottom:4px}.booking-otp-panel{margin-top:18px;padding:18px;border:1.5px solid var(--theme-primary,#214b3b);border-radius:14px;background:color-mix(in srgb,var(--theme-primary,#214b3b) 6%,transparent);display:grid;gap:14px}.booking-otp-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}.booking-otp-head p{margin:0;font-size:14px;line-height:1.5}.booking-otp-input{font-size:24px!important;font-weight:700!important;letter-spacing:0.35em;text-align:center;font-variant-numeric:tabular-nums}.booking-otp-actions{display:flex;gap:10px;flex-wrap:wrap}.booking-otp-link{width:auto!important;min-height:38px!important;padding:8px 14px!important;font-size:13px!important;background:transparent!important;border:1px solid color-mix(in srgb,currentColor 26%,transparent)!important}.booking-otp-verified{margin-top:16px;padding:12px 16px;border-radius:10px;border:1px solid var(--theme-primary,#214b3b);background:color-mix(in srgb,var(--theme-primary,#214b3b) 10%,transparent);display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;font-size:14px}@supports(padding:max(0px)){.booking-widget{padding-left:max(20px,env(safe-area-inset-left));padding-right:max(20px,env(safe-area-inset-right))}}@media(max-width:550px){.booking-widget input,.booking-widget select,.booking-widget button{font-size:16px}.booking-fields,.booking-services{grid-template-columns:1fr}.booking-bundle{align-items:flex-start;flex-direction:column;gap:8px}}`;

export function BookingWidget({
  locationId,
  timezone = 'America/Sao_Paulo',
  services,
  professionals,
  preview = false,
  whatsappOtpRequired,
}: {
  locationId: string;
  timezone?: string;
  services: readonly Service[];
  professionals: readonly Professional[];
  preview?: boolean;
  whatsappOtpRequired?: boolean;
}) {
  const [ready, setReady] = useState(false);
  const [otpRequired, setOtpRequired] = useState<boolean>(Boolean(whatsappOtpRequired));
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [professionalChoice, setProfessional] = useState('');
  const selectedServices = services.filter(service => serviceIds.includes(service.id));
  const eligibleProfessionals = professionalsForServices(professionals, serviceIds);
  const professional = bookingSelection(eligibleProfessionals, professionalChoice);
  const estimatedDuration = selectedServices.reduce((total, service) => total + (service.durationMinutes ?? 0), 0);
  const estimatedTotal = selectedServices.reduce((total, service) => total + (service.priceCents ?? 0), 0);
  const [date, setDate] = useState('');
  const [slot, setSlot] = useState('');
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [otpSending, setOtpSending] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [customerMode, setCustomerMode] = useState<'guest' | 'returning'>('guest');
  const [customer, setCustomer] = useState({ name: '', phone: '', email: '' });
  const [whatsappOptIn, setWhatsappOptIn] = useState(false);
  const [otpChallenge, setOtpChallenge] = useState<OtpChallengeState | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [resendCountdown, setResendCountdown] = useState(0);
  const [verifiedPhone, setVerifiedPhone] = useState<VerifiedPhoneState | null>(null);
  const [receipt, setReceipt] = useState<{ id: string; startsAt: string; totalCents: number; whatsappVerified: boolean } | null>(null);
  const [today, setToday] = useState('');
  const attempt = useRef<string | null>(null);
  const otpInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setReady(true);
    setToday(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
  }, [timezone]);

  useEffect(() => {
    if (whatsappOtpRequired !== undefined) {
      setOtpRequired(whatsappOtpRequired);
      return;
    }
    if (preview) return;
    const controller = new AbortController();
    fetch('/api/booking/options', { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) return null;
        return response.json() as Promise<{ whatsappOtpRequired?: boolean }>;
      })
      .then(data => {
        if (!controller.signal.aborted && typeof data?.whatsappOtpRequired === 'boolean') {
          setOtpRequired(data.whatsappOtpRequired);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [preview, whatsappOtpRequired]);

  useEffect(() => {
    if (resendCountdown <= 0) return;
    const timer = setTimeout(() => setResendCountdown(current => Math.max(0, current - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendCountdown]);

  useEffect(() => {
    if (otpChallenge && otpInputRef.current) {
      otpInputRef.current.focus();
    }
  }, [otpChallenge]);

  const parsedPhone = parsePhone(customer.phone);
  const isPhoneVerified = Boolean(verifiedPhone && verifiedPhone.phone === parsedPhone);

  function resetOtpState() {
    setOtpChallenge(null);
    setOtpCode('');
    setResendCountdown(0);
    setVerifiedPhone(null);
    attempt.current = null;
    setUncertain(false);
  }

  function resetAvailability() {
    setSlot('');
    setAvailability(null);
    setLoading(false);
    setError('');
    setUncertain(false);
    attempt.current = null;
  }

  function toggleService(serviceId: string, selected: boolean) {
    setServiceIds(current => selected ? [...current, serviceId] : current.filter(id => id !== serviceId));
    setProfessional('');
    resetAvailability();
  }

  function updatePhone(value: string) {
    const masked = maskPhone(value);
    const nextParsed = parsePhone(masked);
    setCustomer(current => ({ ...current, phone: masked }));
    if ((otpChallenge && otpChallenge.phone !== nextParsed) || (verifiedPhone && verifiedPhone.phone !== nextParsed)) {
      resetOtpState();
    } else {
      attempt.current = null;
    }
  }

  useEffect(() => {
    if (preview || !serviceIds.length || !professional || !date) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setAvailability(null);
    const query = new URLSearchParams({ locationId, professionalId: professional, serviceIds: [...serviceIds].sort().join(','), date });
    fetch(`/api/booking/availability?${query}`, { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Não foi possível consultar esta data. Escolha uma data futura.');
        return response.json() as Promise<Availability>;
      })
      .then(data => { if (!controller.signal.aborted) setAvailability(data); })
      .catch(err => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Não foi possível consultar os horários.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [preview, locationId, serviceIds, professional, date]);

  async function requestOtpCode() {
    if (otpSending || sending) return;
    const trimmedName = customer.name.trim();
    if (!trimmedName) {
      setError('Informe seu nome completo para continuar.');
      return;
    }
    if (!e164Regex.test(parsedPhone)) {
      setError('Informe um celular (WhatsApp) válido com DDD.');
      return;
    }

    setOtpSending(true);
    setError('');
    try {
      const response = await fetch('/api/booking/otp-send', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone: parsedPhone }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        const failure = await readErrorMessage(
          response,
          response.status === 429
            ? 'Muitas solicitações. Aguarde um instante e tente novamente.'
            : 'Não foi possível enviar o código no WhatsApp. Revise o número e tente novamente.',
        );
        throw new Error(failure.message);
      }
      const data = await response.json() as { challengeId: string; resendAfterSeconds?: number; maskedPhone?: string };
      if (typeof data.challengeId !== 'string' || !data.challengeId) {
        throw new Error('Não foi possível iniciar a verificação. Tente novamente.');
      }
      setOtpChallenge({
        challengeId: data.challengeId,
        phone: parsedPhone,
        maskedPhone: data.maskedPhone || customer.phone,
      });
      setOtpCode('');
      setVerifiedPhone(null);
      setResendCountdown(typeof data.resendAfterSeconds === 'number' ? data.resendAfterSeconds : 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha de conexão ao enviar o código no WhatsApp.');
    } finally {
      setOtpSending(false);
    }
  }

  async function submitBooking(verificationToken?: string) {
    const normalizedEmail = customerMode === 'guest' ? (customer.email.trim() || null) : null;
    if (!attempt.current) {
      const payload: Record<string, unknown> = {
        locationId,
        professionalId: professional,
        serviceIds: [...serviceIds].sort(),
        startsAt: slot,
        idempotencyKey: crypto.randomUUID(),
        customer: {
          name: customer.name.trim(),
          phone: parsedPhone,
          email: normalizedEmail,
          notes: null,
          ...(verificationToken ? {} : { whatsappOptIn }),
        },
      };
      if (verificationToken) {
        payload.verificationToken = verificationToken;
      }
      attempt.current = JSON.stringify(payload);
    }

    const response = await fetch('/api/booking/appointments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: attempt.current,
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      if (response.status >= 500 || response.status === 429) {
        throw new Error('A confirmação ainda não chegou. Repita a confirmação do mesmo pedido.');
      }
      attempt.current = null;
      setUncertain(false);
      if (response.status === 401) {
        const failure = await readErrorMessage(response, 'Valide seu número de WhatsApp com o código enviado antes de confirmar.');
        setOtpRequired(true);
        setVerifiedPhone(null);
        setOtpChallenge(null);
        setOtpCode('');
        throw new Error(failure.message);
      }
      if (response.status === 409) {
        const failure = await readErrorMessage(
          response,
          verificationToken
            ? 'Este horário foi ocupado. Escolha outro horário — seu WhatsApp continua validado.'
            : 'Este horário foi ocupado. Altere a data para consultar novos horários.',
        );
        setSlot('');
        setAvailability(null);
        throw new Error(failure.message);
      }
      const failure = await readErrorMessage(response, 'Revise seus dados. O telefone deve ter DDD e número válido.');
      throw new Error(failure.message);
    }

    const result = await response.json();
    if (typeof result.id !== 'string' || typeof result.startsAt !== 'string' || typeof result.totalCents !== 'number') {
      throw new Error('Resposta incompleta. Repita a confirmação.');
    }
    setReceipt({
      id: result.id,
      startsAt: result.startsAt,
      totalCents: result.totalCents,
      whatsappVerified: Boolean(verificationToken),
    });
    attempt.current = null;
    setUncertain(false);
    setOtpChallenge(null);
    setOtpCode('');
    setVerifiedPhone(null);
  }

  async function confirmBooking(event: FormEvent) {
    event.preventDefault();
    if (sending || otpSending || !slot || !professional || !serviceIds.length) return;

    if (otpRequired && !isPhoneVerified && !attempt.current) {
      if (!otpChallenge) {
        await requestOtpCode();
        return;
      }
      const cleanCode = otpCode.replace(/\D/g, '');
      if (cleanCode.length !== 6) {
        setError('Digite o código de 6 dígitos enviado no seu WhatsApp.');
        return;
      }
      setSending(true);
      setError('');
      try {
        const verifyResponse = await fetch('/api/booking/otp-verify', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            challengeId: otpChallenge.challengeId,
            phone: otpChallenge.phone,
            code: cleanCode,
          }),
          signal: AbortSignal.timeout(15000),
        });
        if (!verifyResponse.ok) {
          const failure = await readErrorMessage(
            verifyResponse,
            verifyResponse.status === 429
              ? 'Muitas tentativas seguidas. Aguarde um instante.'
              : 'Código de verificação inválido ou expirado.',
          );
          throw new Error(failure.message);
        }
        const verified = await verifyResponse.json() as { verificationToken?: string };
        if (typeof verified.verificationToken !== 'string' || !verified.verificationToken) {
          throw new Error('Não foi possível validar o código. Tente novamente.');
        }
        setVerifiedPhone({ phone: otpChallenge.phone, token: verified.verificationToken });
        setOtpChallenge(null);
        setOtpCode('');
        await submitBooking(verified.verificationToken);
      } catch (err) {
        setUncertain(attempt.current !== null);
        setError(err instanceof Error ? err.message : 'Falha de conexão. Tente novamente.');
      } finally {
        setSending(false);
      }
      return;
    }

    setSending(true);
    setError('');
    try {
      await submitBooking(isPhoneVerified ? verifiedPhone?.token : undefined);
    } catch (err) {
      setUncertain(attempt.current !== null);
      setError(err instanceof Error ? err.message : 'Falha de conexão. Repita a confirmação do mesmo pedido.');
    } finally {
      setSending(false);
    }
  }

  if (preview) {
    return (
      <div className="booking-widget">
        <style>{styles}</style>
        <h3>Reserve seu horário</h3>
        <p>Combine os serviços que deseja e encontre um horário com a duração correta.</p>
        {services.slice(0, 3).map(item => <p key={item.id}>{item.name} · <strong>{item.priceLabel}</strong></p>)}
        <small>Prévia da agenda. Reservas disponíveis no site publicado.</small>
      </div>
    );
  }

  if (receipt) {
    const duration = availability?.durationMinutes ?? estimatedDuration;
    const downloadIcs = () => {
      const ics = buildBookingIcs({
        id: receipt.id,
        startsAt: receipt.startsAt,
        durationMinutes: duration,
        services: selectedServices.map(s => s.name),
      });
      const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `agendamento-${receipt.id}.ics`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    return (
      <div className="booking-widget">
        <style>{styles}</style>
        <h3>Agendamento confirmado</h3>
        <p>{new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long', timeStyle: 'short', timeZone: timezone }).format(new Date(receipt.startsAt))}</p>
        <ul className="booking-confirmed-services">{selectedServices.map(service => <li key={service.id}>{service.name}</li>)}</ul>
        <div className="booking-bundle">
          <div><span>Tempo estimado</span><strong>{duration} minutos</strong></div>
          <div><span>Valor total</span><strong>{money(receipt.totalCents)}</strong></div>
        </div>
        {receipt.whatsappVerified && (
          <p className="booking-otp-notice" role="status">
            <strong>WhatsApp validado</strong>
            A confirmação do agendamento e um lembrete 1 hora antes do corte serão enviados para o seu WhatsApp.
          </p>
        )}
        <small>Protocolo: {receipt.id}</small>
        <div style={{ display: 'grid', gap: 10 }}>
          <button type="button" className="booking-submit" onClick={downloadIcs}>Salvar na agenda (.ics)</button>
          <button
            type="button"
            onClick={() => {
              setReceipt(null);
              setServiceIds([]);
              setProfessional('');
              setSlot('');
              setAvailability(null);
              setDate('');
              setCustomer({ name: '', phone: '', email: '' });
              setWhatsappOptIn(false);
              resetOtpState();
            }}
          >
            Fazer outro agendamento
          </button>
        </div>
      </div>
    );
  }

  const submitLabel = sending
    ? 'Aguarde…'
    : uncertain
      ? 'Repetir confirmação'
      : otpRequired && !isPhoneVerified
        ? otpChallenge
          ? 'Validar código e confirmar agendamento'
          : otpSending
            ? 'Enviando código…'
            : 'Enviar código no WhatsApp'
        : 'Confirmar agendamento';

  return (
    <div className="booking-widget">
      <style>{styles}</style>
      <h3>Reserve seu horário</h3>
      <p>Selecione um ou mais serviços para calcular o tempo e o valor da visita.</p>
      {error && <div className="booking-feedback" role="alert">{error}</div>}
      <fieldset disabled={!ready || sending || otpSending || uncertain} style={{ border: 0, padding: 0 }}>
        <fieldset className="booking-service-fieldset">
          <legend>Serviços</legend>
          <p className="booking-service-help">Escolha até 10 serviços realizados pela mesma pessoa.</p>
          <div className="booking-services">
            {services.map(service => {
              const selected = serviceIds.includes(service.id);
              return (
                <label className="booking-service-option" data-selected={selected} key={service.id}>
                  <input
                    type="checkbox"
                    checked={selected}
                    disabled={!selected && serviceIds.length >= 10}
                    onChange={event => toggleService(service.id, event.target.checked)}
                  />
                  <span>
                    <strong>{service.name}</strong>
                    <small>{service.durationMinutes} min · {money(service.priceCents ?? 0)}</small>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
        {!!serviceIds.length && (
          <div className="booking-bundle" role="status">
            <div>
              <span>{serviceIds.length} {serviceIds.length === 1 ? 'serviço selecionado' : 'serviços selecionados'}</span>
              <strong>{estimatedDuration} minutos</strong>
            </div>
            <div>
              <span>Valor estimado</span>
              <strong>{money(estimatedTotal)}</strong>
            </div>
          </div>
        )}
        <div className="booking-fields">
          {eligibleProfessionals.length > 1 ? (
            <label>
              Profissional
              <select
                aria-label="Profissional"
                value={professional}
                onChange={event => { setProfessional(event.target.value); resetAvailability(); }}
              >
                <option value="">Selecione</option>
                {eligibleProfessionals.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
          ) : eligibleProfessionals[0] ? (
            <p className="booking-choice-summary">Seu atendimento com<br /><strong>{eligibleProfessionals[0].name}</strong></p>
          ) : serviceIds.length ? (
            <p role="status">Nenhum profissional realiza todos os serviços selecionados. Remova um serviço ou entre em contato com a barbearia.</p>
          ) : null}
          <label>
            Data
            <span className="booking-date-control">
              <input
                aria-label="Data"
                type="date"
                value={date}
                min={today}
                onChange={event => { setDate(event.target.value); resetAvailability(); }}
                disabled={!professional}
              />
              <svg className="booking-date-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 5h14v16H5zM8 3v4m8-4v4M5 10h14" />
              </svg>
            </span>
          </label>
        </div>
        <small>Horários no fuso {timezone}.</small>
        {loading && <p role="status">Consultando horários…</p>}
        {availability && (
          <>
            <div className="booking-summary">
              Tempo: <strong>{availability.durationMinutes} minutos</strong> · Valor total: <strong>{money(availability.totalCents)}</strong>
            </div>
            <div className="booking-slots">
              {availability.slots.map(item => (
                <button
                  type="button"
                  key={item.startsAt}
                  aria-pressed={slot === item.startsAt}
                  onClick={() => { setSlot(item.startsAt); attempt.current = null; }}
                >
                  {new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: availability.timezone }).format(new Date(item.startsAt))}
                </button>
              ))}
            </div>
            {!availability.slots.length && <p>Nenhum horário disponível nesta data.</p>}
          </>
        )}
      </fieldset>
      {slot && (
        <form onSubmit={confirmBooking} noValidate>
          <fieldset disabled={sending || otpSending || uncertain} style={{ border: 0, padding: 0 }}>
            <div style={{ display: 'flex', gap: '8px', marginBottom: '18px', padding: '4px', background: 'color-mix(in srgb, currentColor 5%, transparent)', borderRadius: '10px' }}>
              <button
                type="button"
                onClick={() => { setCustomerMode('guest'); attempt.current = null; }}
                aria-pressed={customerMode === 'guest'}
                style={{ flex: 1, border: 0, padding: '10px', borderRadius: '8px', background: customerMode === 'guest' ? 'var(--theme-surface, #fff)' : 'transparent', color: 'inherit', fontWeight: customerMode === 'guest' ? 600 : 400, boxShadow: customerMode === 'guest' ? '0 2px 8px -2px color-mix(in srgb, currentColor 20%, transparent)' : 'none' }}
              >
                Convidado
              </button>
              <button
                type="button"
                onClick={() => { setCustomerMode('returning'); attempt.current = null; }}
                aria-pressed={customerMode === 'returning'}
                style={{ flex: 1, border: 0, padding: '10px', borderRadius: '8px', background: customerMode === 'returning' ? 'var(--theme-surface, #fff)' : 'transparent', color: 'inherit', fontWeight: customerMode === 'returning' ? 600 : 400, boxShadow: customerMode === 'returning' ? '0 2px 8px -2px color-mix(in srgb, currentColor 20%, transparent)' : 'none' }}
              >
                Já sou cliente
              </button>
            </div>
            <div className="booking-fields">
              <label>
                Nome completo {customerMode === 'returning' && <small style={{ display: 'inline', opacity: 0.7, margin: 0 }}>(para confirmação)</small>}
                <input
                  required
                  maxLength={120}
                  autoComplete="name"
                  value={customer.name}
                  onChange={event => { setCustomer({ ...customer, name: event.target.value }); attempt.current = null; }}
                />
              </label>
              <label>
                Celular (WhatsApp)
                <input
                  type="tel"
                  required
                  minLength={14}
                  maxLength={15}
                  autoComplete="tel"
                  placeholder="(11) 99999-9999"
                  readOnly={Boolean(otpChallenge) || isPhoneVerified}
                  value={customer.phone}
                  onChange={event => updatePhone(event.target.value)}
                />
              </label>
              {customerMode === 'guest' && (
                <label>
                  E-mail <small style={{ display: 'inline', opacity: 0.7, margin: 0 }}>(opcional)</small>
                  <input
                    type="email"
                    maxLength={254}
                    autoComplete="email"
                    value={customer.email}
                    onChange={event => { setCustomer({ ...customer, email: event.target.value }); attempt.current = null; }}
                  />
                </label>
              )}
            </div>

            {!otpRequired && (
              <label className="booking-service-option" data-selected={whatsappOptIn} style={{ marginTop: '14px' }}>
                <input
                  type="checkbox"
                  name="whatsappOptIn"
                  checked={whatsappOptIn}
                  onChange={event => { setWhatsappOptIn(event.target.checked); attempt.current = null; }}
                />
                <span>
                  <strong>Receber confirmação e lembrete no WhatsApp</strong>
                  <small>Enviaremos a confirmação do horário e um lembrete 1 hora antes do corte.</small>
                </span>
              </label>
            )}

            {otpRequired && !otpChallenge && !isPhoneVerified && (
              <div className="booking-otp-notice" role="note">
                <strong>Validação pelo WhatsApp</strong>
                Enviaremos um código de 6 dígitos no seu WhatsApp para confirmar seu número. Ao validar, você também receberá a confirmação do agendamento e um lembrete 1 hora antes do corte.
              </div>
            )}

            {otpRequired && otpChallenge && !isPhoneVerified && (
              <div className="booking-otp-panel" role="region" aria-label="Código de verificação do WhatsApp">
                <div className="booking-otp-head">
                  <p>
                    Enviamos um código de 6 dígitos para <strong>{otpChallenge.maskedPhone}</strong> no WhatsApp.
                  </p>
                  <button
                    type="button"
                    className="booking-otp-link"
                    onClick={() => { resetOtpState(); setError(''); }}
                  >
                    Alterar número
                  </button>
                </div>
                <label>
                  Código de verificação
                  <input
                    ref={otpInputRef}
                    className="booking-otp-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="\d{6}"
                    maxLength={6}
                    placeholder="000000"
                    value={otpCode}
                    onChange={event => {
                      const digits = event.target.value.replace(/\D/g, '').slice(0, 6);
                      setOtpCode(digits);
                      setError('');
                    }}
                  />
                </label>
                <div className="booking-otp-actions">
                  <button
                    type="button"
                    className="booking-otp-link"
                    disabled={otpSending || resendCountdown > 0}
                    onClick={() => void requestOtpCode()}
                  >
                    {otpSending
                      ? 'Reenviando…'
                      : resendCountdown > 0
                        ? `Reenviar código em ${resendCountdown}s`
                        : 'Reenviar código'}
                  </button>
                </div>
              </div>
            )}

            {otpRequired && isPhoneVerified && (
              <div className="booking-otp-verified" role="status">
                <span><strong>WhatsApp validado</strong> ({customer.phone}) — confirmação e lembrete ativos.</span>
                <button
                  type="button"
                  className="booking-otp-link"
                  onClick={() => { resetOtpState(); setError(''); }}
                >
                  Trocar número
                </button>
              </div>
            )}
          </fieldset>
          <button
            className="booking-submit"
            disabled={sending || otpSending || (otpRequired && Boolean(otpChallenge) && !isPhoneVerified && otpCode.length !== 6)}
          >
            {submitLabel}
          </button>
        </form>
      )}
    </div>
  );
}
