import React, { useMemo, useState, useEffect, Component, Suspense } from "react";
import { DRINK_CATEGORIES as DRINK_CATEGORIES_DEFAULT, GROCERY_CATEGORIES as GROCERY_CATEGORIES_DEFAULT, applyMenuOverrides } from "./menuData";
import { supabase } from "./supabaseClient.js";

// Wraps React.lazy to auto-reload the page on chunk-not-found errors (e.g. after a Vercel deploy)
const lazyWithReload = (fn) =>
  React.lazy(() =>
    fn().catch((e) => {
      if (/Failed to fetch|Loading chunk|ChunkLoad/i.test(String(e))) {
        window.location.reload();
        return new Promise(() => {});
      }
      throw e;
    })
  );

// Heavy admin components — loaded only when actually navigated to
const ConciergePanel   = lazyWithReload(() => import("./ConciergePanel"));
const ReunionesPage    = lazyWithReload(() => import("./ConciergePanel").then(m => ({ default: m.ReunionesPage })));
const ItineraryPrintView = lazyWithReload(() => import("./ItineraryPrintView"));
const TwoTravelCatalog = lazyWithReload(() => import("./TwoTravelCatalog"));
const BookingPageLazy  = lazyWithReload(() => import("./BookingPage").then(m => ({ default: m.BookingPage })));
const BodaPanel        = lazyWithReload(() => import("./BodaPanel"));
const BodaPublicView   = lazyWithReload(() => import("./BodaPublicView"));
const BodaRsvpPage     = lazyWithReload(() => import("./BodaRsvpPage"));
const TareasPanel      = lazyWithReload(() => import("./TareasPanel"));
const DirectorioBodas  = lazyWithReload(() => import("./DirectorioBodas"));
const FinanceCashFlow      = lazyWithReload(() => import("./FinancePanel").then(m => ({ default: m.FinanceCashFlow })));
const FinanceMovimientos   = lazyWithReload(() => import("./FinancePanel").then(m => ({ default: m.FinanceMovimientos })));
const FinanceCierre        = lazyWithReload(() => import("./FinancePanel").then(m => ({ default: m.FinanceCierre })));
const FinanceTemplates     = lazyWithReload(() => import("./FinancePanel").then(m => ({ default: m.FinanceTemplates })));
const FinanceReservaciones    = lazyWithReload(() => import("./FinancePanel").then(m => ({ default: m.FinanceReservaciones })));
const FinancePagosProveedores = lazyWithReload(() => import("./FinancePanel").then(m => ({ default: m.FinancePagosProveedores })));
const FinanceCheckin          = lazyWithReload(() => import("./FinancePanel").then(m => ({ default: m.FinanceCheckin })));
const FinanceTransporte       = lazyWithReload(() => import("./FinancePanel").then(m => ({ default: m.FinanceTransporte })));
const MenuAdminPanel          = lazyWithReload(() => import("./ConciergePanel").then(m => ({ default: m.MenuAdminPanel })));
const ClientCheckinPanel      = lazyWithReload(() => import("./ClientCheckinPanel"));
const TicketsPage             = lazyWithReload(() => import("./TicketsPage").then(m => ({ default: m.TicketsPage })));
const GastosFijosPage         = lazyWithReload(() => import("./GastosFijosPage").then(m => ({ default: m.GastosFijosPage })));

function PageLoader() {
  return (
    <div style={{minHeight:"100vh",display:"flex",alignItems:"center",justifyContent:"center",background:"#f7f4ef"}}>
      <div style={{width:32,height:2,background:"#9a7d52",animation:"pulse 1.2s ease-in-out infinite"}}/>
      <style>{`@keyframes pulse{0%,100%{opacity:.3}50%{opacity:1}}`}</style>
    </div>
  );
}

class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(e) { return { error: e }; }
  render() {
    const err = this.state.error;
    if (err) {
      if (/Failed to fetch|Loading chunk|ChunkLoad/i.test(String(err))) {
        window.location.reload();
        return null;
      }
      return (
        <div style={{padding:32,fontFamily:"monospace",background:"#fff1f1",minHeight:"100vh"}}>
          <h2 style={{color:"#c00",marginBottom:12}}>⚠️ Runtime Error</h2>
          <pre style={{whiteSpace:"pre-wrap",fontSize:13,color:"#333"}}>
            {err?.message || String(err)}
            {"\n\n"}
            {err?.stack}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

import { updateKickoffInSheet, fetchKickoffsFromSheet, saveKickoffToSheet, fetchKickoffById, fetchErrorLog, appendErrorLogEntry, deleteErrorLogEntry } from "./sheetServices";

async function getKickoffByIdFromSheet(id) {
  return fetchKickoffById(id);
}

const translations = {
  en: {
    title: "How was your trip?",
    subtitle:
      "This takes just a few minutes and helps us keep refining every detail of the experience we create for our clients.",
    submit: "Submit feedback",
    saving: "Saving...",
    thankYou: "Thank you for sharing",
    received: "Feedback Received",
    thanksBody:
      "We appreciate your time. Every note helps us improve future experiences.",

    guest: "Guest",
    trip: "Trip",
    privateGuest: "Private",
    privateTrip: "Curated Experience",

    tripDetailsTitle: "Trip Details",
    tripDetailsSubtitle: "Choose what information applies to you from the drop down menu.",
    destination: "Destination",
    concierge: "Your Concierge",
    occasion: "The Occasion",

    bigPictureTitle: "The Big Picture",
    bigPictureSubtitle: "Your overall impression of the experience.",
    overallExperienceLabel:
      "On a scale of 1 to 10, how was your overall experience?",
    overallExperienceHint:
      "1 = Significant issues · 5–6 = Room for improvement · 10 = Flawless",
    overallReasonLabel: "What stood out — good or bad?",
    overallReasonPlaceholder: "Tell us what shaped the experience most.",

    oneThingTitle: 'The "One Thing"',
    oneThingSubtitle:
      "Your honest note — the one thing we could improve.",
    oneThingLabel:
      "If you could improve one thing, what would it be?",
    oneThingPlaceholder: "No filters — we can take it.",

    optional: "Optional",
    moreFeedbackTitle:
      "If you have a bit more time, we'd love to hear more.",
    moreFeedbackToggleShow: "Click here to share more.",
    moreFeedbackToggleHide: "Click here to hide.",

    beforeArrivalTitle: "Before You Arrived",
    beforeArrivalSubtitle: "",
    itinerary: "Itinerary",
    itineraryHint:
      "Did your itinerary feel clear, complete, and well-organized?",
    communication: "Communication",
    communicationHint:
      "Was your concierge easy to communicate with before your trip?",
    readiness: "Readiness",
    readinessHint:
      "Did you feel ready and taken care of before your arrival?",

    teamPropertyTitle: "Your Stay",
    teamPropertySubtitle: "",
    propertyRatingLabel:
      "How would you rate the property and accommodations?",
    propertyNotesLabel: "Anything else we should know about the property?",
    propertyNotesPlaceholder: "Share anything worth noting.",

    amenitiesLabel: "Amenities",
    amenitiesPlaceholder: "What did you like? What was missing?",

    duringStayTitle: "During Your Visit",
    duringStaySubtitle: "Execution & Service",
    responsiveness: "Responsiveness",
    responsivenessHint:
      "When you needed something, how quickly did we respond?",
    problemSolving: "Problem Solving",
    problemSolvingHint:
      "If anything came up during your trip, how well did we handle it?",
    personalTouch: "Personal Touch",
    personalTouchHint:
      "How tailored did the experiences feel to your group's preferences?",
    stayNotesPlaceholder:
      "If you'd like, leave any extra notes here.",

    loyaltyTitle: "Would You Come Back?",
    bookAgainLabel: "Would you book with us again?",
    recommendLabel: "Would you recommend us to a friend?",

    reviewTitle: "Loved your experience?",
    reviewSubtitle:
      "We'd really appreciate it if you shared it publicly.",
    reviewButton: "Leave a review on Tripadvisor",

    readySubmit: "Ready to submit?",
    readySubmitSubtitle:
      "Your notes help us refine every detail of the experience.",

    options: {
      destinations: ["Cartagena", "CDMX", "Medellín", "Tulum"],
      concierges: ["Caro", "Dani", "Giulia", "Natalia", "Nataly"],
      occasions: [
        "Anniversary",
        "Bachelor/Bachelorette",
        "Birthday",
        "Family",
        "Friends Trip",
        "Just because!",
      ],
      venueTypes: ["Villa", "Hotel", "Yacht", "Apartment", "Other"],
      yesNo: ["Yes", "No"],
    },
  },

  es: {
    title: "¿Cómo estuvo tu viaje?",
    subtitle:
      "Esto toma solo unos minutos y nos ayuda a seguir mejorando cada detalle de la experiencia que creamos para nuestros clientes.",
    submit: "Enviar feedback",
    saving: "Guardando...",
    thankYou: "Gracias por compartir",
    received: "Feedback recibido",
    thanksBody:
      "Agradecemos tu tiempo. Cada comentario nos ayuda a mejorar futuras experiencias.",

    guest: "Huésped",
    trip: "Viaje",
    privateGuest: "Privado",
    privateTrip: "Experiencia curada",

    tripDetailsTitle: "Detalles del viaje",
    tripDetailsSubtitle: "Selecciona la información que aplique a tu experiencia en el menú desplegable.",
    destination: "Destino",
    concierge: "Tu concierge",
    occasion: "La ocasión",

    bigPictureTitle: "La visión general",
    bigPictureSubtitle: "Tu impresión general de la experiencia.",
    overallExperienceLabel:
      "En una escala del 1 al 10, ¿cómo fue tu experiencia general?",
    overallExperienceHint:
      "1 = Problemas significativos · 5–6 = Hay margen de mejora · 10 = Impecable",
    overallReasonLabel: "¿Qué destacó — bueno o malo?",
    overallReasonPlaceholder:
      "Cuéntanos qué fue lo que más influyó en tu experiencia.",

    oneThingTitle: 'La "Una Cosa"',
    oneThingSubtitle:
      "Tu comentario más honesto: esa una cosa que podríamos mejorar.",
    oneThingLabel:
      "Si pudieras mejorar una sola cosa, ¿cuál sería?",
    oneThingPlaceholder: "Sin filtros, lo podemos recibir.",

    optional: "Opcional",
    moreFeedbackTitle:
      "Si tienes un poco más de tiempo, nos encantaría saber más.",
    moreFeedbackToggleShow: "Haz clic aquí para compartir más.",
    moreFeedbackToggleHide: "Haz clic aquí para ocultar.",

    beforeArrivalTitle: "Antes de llegar",
    beforeArrivalSubtitle: "",
    itinerary: "Itinerario",
    itineraryHint:
      "¿Tu itinerario se sintió claro, completo y bien organizado?",
    communication: "Comunicación",
    communicationHint:
      "¿Fue fácil comunicarse con tu concierge antes del viaje?",
    readiness: "Preparación",
    readinessHint:
      "¿Te sentiste listo/a y bien atendido/a antes de tu llegada?",

    teamPropertyTitle: "Tu estadía",
    teamPropertySubtitle: "",
    propertyRatingLabel:
      "¿Cómo calificarías la propiedad y el alojamiento?",
    propertyNotesLabel:
      "¿Hay algo más que debamos saber sobre la propiedad?",
    propertyNotesPlaceholder: "Comparte cualquier detalle importante.",

    amenitiesLabel: "Amenidades",
    amenitiesPlaceholder: "¿Qué te gustó? ¿Qué hizo falta?",

    duringStayTitle: "Durante tu visita",
    duringStaySubtitle: "Ejecución y servicio",
    responsiveness: "Capacidad de respuesta",
    responsivenessHint:
      "Cuando necesitabas algo, ¿qué tan rápido respondimos?",
    problemSolving: "Resolución de problemas",
    problemSolvingHint:
      "Si surgió algo durante el viaje, ¿qué tan bien lo manejamos?",
    personalTouch: "Toque personal",
    personalTouchHint:
      "¿Qué tan adaptadas se sintieron las experiencias a las preferencias de tu grupo?",
    stayNotesPlaceholder:
      "Si quieres, puedes dejar aquí cualquier comentario adicional.",

    loyaltyTitle: "¿Volverías?",
    bookAgainLabel: "¿Reservarías con nosotros otra vez?",
    recommendLabel: "¿Nos recomendarías a un amigo?",

    reviewTitle: "¿Te encantó la experiencia?",
    reviewSubtitle:
      "Nos ayudaría muchísimo si la compartes públicamente.",
    reviewButton: "Dejar una reseña en Tripadvisor",

    readySubmit: "¿Listo para enviar?",
    readySubmitSubtitle:
      "Tus comentarios nos ayudan a mejorar cada detalle de la experiencia.",

    options: {
      destinations: ["Cartagena", "CDMX", "Medellín", "Tulum"],
      concierges: ["Caro", "Dani", "Giulia", "Natalia", "Nataly"],
      occasions: [
        "Aniversario",
        "Cumpleaños",
        "Despedida de soltero/a",
        "Familia",
        "Viaje con amigos",
        "¡Porque sí!",
      ],
      venueTypes: ["Villa", "Hotel", "Yate", "Apartamento", "Otro"],
      yesNo: ["Sí", "No"],
    },
  },
};

/* ── Shared form components — defined OUTSIDE FeedbackForm so React
   doesn't remount them on every keystroke (would cause focus loss). ── */

function FbSection({ eyebrow, title, subtitle, children }) {
  return (
    <section className="rounded-[28px] border border-stone-200 bg-white p-6 shadow-sm">
      {eyebrow && <p className="text-[10px] uppercase tracking-[0.28em] text-stone-400">{eyebrow}</p>}
      <h2 className="mt-2 text-2xl font-semibold tracking-tight text-stone-800">{title}</h2>
      {subtitle && <p className="mt-2 max-w-2xl text-sm leading-6 text-stone-500">{subtitle}</p>}
      <div className="mt-6 space-y-6">{children}</div>
    </section>
  );
}

function FbLabel({ children }) {
  return <label className="block text-sm font-medium text-stone-700">{children}</label>;
}

function FbTextarea({ value, onChange, placeholder, rows = 5 }) {
  return (
    <textarea
      value={value}
      onChange={onChange}
      rows={rows}
      placeholder={placeholder}
      className="mt-3 w-full rounded-[18px] border border-stone-200 bg-stone-50 px-4 py-4 text-sm text-stone-800 placeholder:text-stone-400 outline-none transition focus:border-stone-400 focus:bg-white resize-none"
    />
  );
}

const STAR_LABELS = { 1: "⭐ Poor", 2: "⭐⭐ Could be better", 3: "⭐⭐⭐ Good", 4: "⭐⭐⭐⭐ Great", 5: "⭐⭐⭐⭐⭐ Exceptional" };

function FbScorePills({ value, onChange, min = 1, max = 10, allowNA = false }) {
  const values = Array.from({ length: max - min + 1 }, (_, i) => String(i + min));
  const showStars = max === 5 && min === 1;
  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-2">
        {allowNA && (
          <button type="button" onClick={() => onChange("N/A")}
            className={`rounded-full px-4 py-2 text-sm transition ${value === "N/A" ? "bg-stone-800 text-white" : "border border-stone-200 bg-white text-stone-600 hover:bg-stone-50"}`}>
            N/A
          </button>
        )}
        {values.map(n => (
          <button key={n} type="button" onClick={() => onChange(n)}
            className={`h-11 min-w-11 rounded-full px-4 text-sm font-medium transition ${value === n ? "bg-stone-800 text-white" : "border border-stone-200 bg-white text-stone-600 hover:bg-stone-50"}`}>
            {n}
          </button>
        ))}
      </div>
      {showStars && value && value !== "N/A" && (
        <p className="mt-2 text-xs text-stone-500">{STAR_LABELS[Number(value)]}</p>
      )}
    </div>
  );
}

function FbSelect({ value, onChange, options, placeholder, hasError }) {
  return (
    <select value={value} onChange={e => onChange(e.target.value)}
      className={`mt-3 w-full rounded-[18px] border px-4 py-3.5 text-sm text-stone-800 bg-white outline-none transition focus:border-stone-400 appearance-none cursor-pointer ${hasError ? "border-red-400 bg-red-50" : "border-stone-200"}`}>
      <option value="" disabled>{placeholder || "— Select —"}</option>
      {options.map(o => <option key={o} value={o}>{o}</option>)}
    </select>
  );
}

function FeedbackForm({ kickoffId }) {
  const params = new URLSearchParams(window.location.search);
  const guestName = params.get("guestName") || "";
  const tripName = params.get("tripName") || "";
  const langParam = params.get("lang");
  // Pre-fill destination and concierge from URL if present
  const preDestination = params.get("destination") || params.get("city") || "";
  const preConcierge  = params.get("concierge")  || "";
  const preConcierge2 = params.get("concierge2") || "";

  const initialLang =
    langParam === "es" || langParam === "en" ? langParam : "en";

  const [lang, setLang] = useState(initialLang);
  const t = translations[lang];

  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showMoreFeedback, setShowMoreFeedback] = useState(false);
  const [errors, setErrors] = useState({});
  // null = not chosen yet, true = already left review, false = hasn't
  const [hasReview, setHasReview] = useState(null);

  const [form, setForm] = useState({
  destination: preDestination,
  concierge: preConcierge,
  concierge2: preConcierge2,
  occasion: "",

  overallExperience: "",
  overallReason: "",

  oneThing: "",

  // Section 04 – Before You Arrived
  itinerary: "",
  communication: "",
  readiness: "",

  // Section 05 – During Your Visit
  responsiveness: "",
  problemSolving: "",
  personalTouch: "",
  stayNotes: "",

  // Section 06 – Your Stay
  propertyRating: "",
  propertyNotes: "",
  amenities: "",

  bookAgain: "",
  recommend: "",
});

  const updateField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const SCRIPT_URL =
  import.meta.env.VITE_GAS_URL_FEEDBACK;

const handleSubmit = async (e) => {
  e.preventDefault();
  if (saving) return;

  // Required field validation
  const newErrors = {};
  if (!form.destination) newErrors.destination = true;
  if (!form.concierge)   newErrors.concierge   = true;
  if (!hasReview && !form.overallExperience) newErrors.overallExperience = true;
  if (Object.keys(newErrors).length > 0) {
    setErrors(newErrors);
    // Scroll to first error
    const first = document.querySelector(".field-error");
    if (first) first.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  setErrors({});

  setSaving(true);

  try {
    const payload = {
      kickoffId: kickoffId || "",
      guestName: guestName || "",
      tripName: tripName || "",
      language: lang,
      ...form,
      submittedAt: new Date().toISOString(),
    };

    const res = await fetch(SCRIPT_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    });

    if (!res.ok) throw new Error("Error guardando");

    setSubmitted(true);

    if (kickoffId) {
      const rating = Number(form.overallExperience) || 0;
      updateKickoffInSheet(kickoffId, {
        status: "feedback_submitted",
        feedbackAt: new Date().toISOString(),
        feedbackDestination: form.destination || "",
        feedbackLanguage:    lang,
        ...(rating > 0       ? { conciergeRating: rating }                  : {}),
        ...(form.service     ? { feedbackService: Number(form.service) }     : {}),
        ...(form.speed       ? { feedbackSpeed:   Number(form.speed)   }     : {}),
        ...(form.overallReason ? { feedbackComment: form.overallReason }     : {}),
      }).catch((e) => console.warn("Could not update kickoff status:", e));
    }
  } catch (err) {
    console.error(err);
    alert("Error guardando feedback");
  } finally {
    setSaving(false);
  }
};

  // Use module-level components (Fb*) — avoids remount on every keystroke
  const Section        = FbSection;
  const Label          = FbLabel;
  const Textarea       = FbTextarea;
  const ScorePills     = FbScorePills;
  const SelectDropdown = FbSelect;

  if (submitted) {
    return (
      <div className="min-h-screen bg-stone-50 px-4 py-10 text-stone-800">
        <div className="mx-auto max-w-3xl rounded-[32px] border border-stone-200 bg-white p-10 shadow-sm">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-stone-800 text-xl font-semibold text-white">
            ✓
          </div>
          <p className="mt-6 text-center text-[11px] uppercase tracking-[0.3em] text-stone-400">
            {t.received}
          </p>
          <h1 className="mt-3 text-center text-4xl font-semibold tracking-tight">
            {t.thankYou}
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-center text-sm leading-7 text-stone-500">
            {t.thanksBody}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-stone-50 text-stone-800">
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="mb-6 rounded-[34px] border border-stone-200 bg-white p-8 shadow-sm">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-3xl">
              <div className="mb-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setLang("en")}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    lang === "en"
                      ? "bg-stone-800 text-white"
                      : "border border-stone-200 bg-white text-stone-600"
                  }`}
                >
                  EN
                </button>
                <button
                  type="button"
                  onClick={() => setLang("es")}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    lang === "es"
                      ? "bg-stone-800 text-white"
                      : "border border-stone-200 bg-white text-stone-600"
                  }`}
                >
                  ES
                </button>
              </div>

              <p className="text-[11px] uppercase tracking-[0.32em] text-stone-400">
                Two Travel Concierge
              </p>

              <h1 className="mt-4 text-4xl font-semibold tracking-tight sm:text-5xl text-stone-800">
                {t.title}
              </h1>

              <p className="mt-4 max-w-2xl text-sm leading-7 text-stone-500">
                {t.subtitle}
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:min-w-[320px]">
              <div className="rounded-[20px] border border-stone-200 bg-stone-50 px-4 py-4">
                <p className="text-[10px] uppercase tracking-[0.22em] text-stone-400">
                  {t.guest}
                </p>
                <p className="mt-2 text-sm font-medium text-stone-700">
                  {guestName || t.privateGuest}
                </p>
              </div>

              <div className="rounded-[20px] border border-stone-200 bg-stone-50 px-4 py-4">
                <p className="text-[10px] uppercase tracking-[0.22em] text-stone-400">
                  {t.trip}
                </p>
                <p className="mt-2 text-sm font-medium text-stone-700">
                  {tripName || t.privateTrip}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* ── Route selector ── */}
        {hasReview === null && (
          <div className="rounded-[28px] border border-stone-200 bg-white p-8 shadow-sm text-center">
            <p className="text-[11px] uppercase tracking-[0.28em] text-stone-400 mb-3">
              {lang === "es" ? "Antes de continuar" : "Before we start"}
            </p>
            <h2 className="text-2xl font-semibold text-stone-800 mb-2">
              {lang === "es"
                ? "¿Ya nos dejaste una reseña en Google o TripAdvisor?"
                : "Did you already leave us a review on Google or TripAdvisor?"}
            </h2>
            <p className="text-sm text-stone-500 mb-8">
              {lang === "es"
                ? "Esto nos ayuda a personalizar tu experiencia de feedback."
                : "This helps us personalize your feedback experience."}
            </p>
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <button type="button"
                onClick={() => setHasReview(true)}
                className="rounded-2xl border-2 border-teal-200 bg-teal-50 px-8 py-5 text-left hover:bg-teal-100 transition">
                <div className="text-2xl mb-2">✅</div>
                <div className="font-semibold text-teal-800 text-sm">
                  {lang === "es" ? "Sí, ya dejé mi reseña" : "Yes, I left a review"}
                </div>
                <div className="text-xs text-teal-600 mt-1">
                  {lang === "es" ? "Ir directo al formulario de feedback" : "Go straight to the feedback form"}
                </div>
              </button>
              <button type="button"
                onClick={() => setHasReview(false)}
                className="rounded-2xl border-2 border-amber-200 bg-amber-50 px-8 py-5 text-left hover:bg-amber-100 transition">
                <div className="text-2xl mb-2">⭐</div>
                <div className="font-semibold text-amber-800 text-sm">
                  {lang === "es" ? "No, aún no lo he hecho" : "No, I haven't yet"}
                </div>
                <div className="text-xs text-amber-600 mt-1">
                  {lang === "es" ? "Calificar mi experiencia aquí" : "Rate my experience here"}
                </div>
              </button>
            </div>
          </div>
        )}

        {hasReview !== null && (
        <form onSubmit={handleSubmit} className="space-y-6">
          <Section
            eyebrow="01"
            title={t.tripDetailsTitle}
            subtitle={t.tripDetailsSubtitle}
          >
            <p className="text-xs text-amber-600 font-medium -mt-2">
              {lang === "es"
                ? "Por favor asegúrate de que la información es correcta."
                : "Please make sure the information is correct."}
            </p>
            <div className="grid gap-6 md:grid-cols-3">
              <div className={errors.destination ? "field-error" : ""}>
                <Label>{t.destination}{errors.destination && <span className="ml-2 text-red-500 text-xs font-normal">({lang === "es" ? "requerido" : "required"})</span>}</Label>
                <SelectDropdown
                  value={form.destination}
                  onChange={(v) => { updateField("destination", v); setErrors(p => ({...p, destination: false})); }}
                  options={t.options.destinations}
                  placeholder={t.destination}
                  hasError={!!errors.destination}
                />
              </div>

              <div className={errors.concierge ? "field-error" : ""}>
                <Label>{t.concierge}{errors.concierge && <span className="ml-2 text-red-500 text-xs font-normal">({lang === "es" ? "requerido" : "required"})</span>}</Label>
                <SelectDropdown
                  value={form.concierge}
                  onChange={(v) => { updateField("concierge", v); setErrors(p => ({...p, concierge: false})); }}
                  options={t.options.concierges}
                  placeholder={t.concierge}
                  hasError={!!errors.concierge}
                />
              </div>

              {preConcierge2 && (
                <div>
                  <Label>{lang === "es" ? "Tu concierge 2" : "Your Concierge 2"}</Label>
                  <SelectDropdown
                    value={form.concierge2}
                    onChange={(v) => updateField("concierge2", v)}
                    options={t.options.concierges}
                    placeholder={lang === "es" ? "Tu concierge 2" : "Your Concierge 2"}
                  />
                </div>
              )}

              <div>
                <Label>{t.occasion}</Label>
                <SelectDropdown
                  value={form.occasion}
                  onChange={(v) => updateField("occasion", v)}
                  options={t.options.occasions}
                  placeholder={t.occasion}
                />
              </div>
            </div>
          </Section>

          <Section
            eyebrow="02"
            title={t.bigPictureTitle}
            subtitle={t.bigPictureSubtitle}
          >
            {!hasReview && (
            <div className={errors.overallExperience ? "field-error" : ""}>
              <Label>
                {t.overallExperienceLabel}
                {errors.overallExperience && <span className="ml-2 text-red-500 text-xs font-normal">({lang === "es" ? "requerido" : "required"})</span>}
              </Label>
              <p className="mt-2 text-xs text-stone-500">
                {t.overallExperienceHint}
              </p>
              <ScorePills
                value={form.overallExperience}
                onChange={(v) => { updateField("overallExperience", v); setErrors(p => ({...p, overallExperience: false})); }}
              />
            </div>
            )}

            <div>
              <Label>{t.overallReasonLabel}</Label>
              <Textarea
                value={form.overallReason}
                onChange={(e) => updateField("overallReason", e.target.value)}
                placeholder={t.overallReasonPlaceholder}
              />
            </div>
          </Section>

          <Section
            eyebrow="03"
            title={t.oneThingTitle}
            subtitle={t.oneThingSubtitle}
          >
            <div>
              <Label>{t.oneThingLabel}</Label>
              <Textarea
                value={form.oneThing}
                onChange={(e) => updateField("oneThing", e.target.value)}
                placeholder={t.oneThingPlaceholder}
              />
            </div>
          </Section>

          <section id="more-feedback-section" className="rounded-[28px] border border-stone-200 bg-white shadow-sm">
            <button
              type="button"
              onClick={() => setShowMoreFeedback((prev) => !prev)}
              className="flex w-full items-center justify-between px-6 py-5 text-left"
            >
              <div>
                <p className="text-[10px] uppercase tracking-[0.28em] text-stone-400">
                  {t.optional}
                </p>
                <h2 className="mt-2 text-2xl font-semibold tracking-tight text-stone-800">
                  {t.moreFeedbackTitle}
                </h2>
                <p className="mt-2 text-sm text-stone-500">
                  {showMoreFeedback
                    ? t.moreFeedbackToggleHide
                    : t.moreFeedbackToggleShow}
                </p>
              </div>

              <div className="ml-4 text-2xl text-stone-500">
                {showMoreFeedback ? "−" : "+"}
              </div>
            </button>

            {showMoreFeedback && (
              <div className="space-y-6 border-t border-stone-200 px-6 pb-6 pt-6">

                {/* 04 — Before You Arrived */}
                <Section
                  eyebrow="04"
                  title={t.beforeArrivalTitle}
                  subtitle={t.beforeArrivalSubtitle || undefined}
                >
                  <div className="grid gap-6 lg:grid-cols-3">
                    <div>
                      <Label>{t.itinerary}</Label>
                      <p className="mt-2 text-xs text-stone-500">{t.itineraryHint}</p>
                      <ScorePills min={1} max={5} value={form.itinerary} onChange={(v) => updateField("itinerary", v)} />
                    </div>
                    <div>
                      <Label>{t.communication}</Label>
                      <p className="mt-2 text-xs text-stone-500">{t.communicationHint}</p>
                      <ScorePills min={1} max={5} value={form.communication} onChange={(v) => updateField("communication", v)} />
                    </div>
                    <div>
                      <Label>{t.readiness}</Label>
                      <p className="mt-2 text-xs text-stone-500">{t.readinessHint}</p>
                      <ScorePills min={1} max={5} value={form.readiness} onChange={(v) => updateField("readiness", v)} />
                    </div>
                  </div>
                </Section>

                {/* 05 — During Your Visit */}
                <Section
                  eyebrow="05"
                  title={t.duringStayTitle}
                  subtitle={t.duringStaySubtitle || undefined}
                >
                  <div className="grid gap-6 lg:grid-cols-3">
                    <div>
                      <Label>{t.responsiveness}</Label>
                      <p className="mt-2 text-xs text-stone-500">{t.responsivenessHint}</p>
                      <ScorePills min={1} max={5} value={form.responsiveness} onChange={(v) => updateField("responsiveness", v)} />
                    </div>
                    <div>
                      <Label>{t.problemSolving}</Label>
                      <p className="mt-2 text-xs text-stone-500">{t.problemSolvingHint}</p>
                      <ScorePills min={1} max={5} allowNA value={form.problemSolving} onChange={(v) => updateField("problemSolving", v)} />
                    </div>
                    <div>
                      <Label>{t.personalTouch}</Label>
                      <p className="mt-2 text-xs text-stone-500">{t.personalTouchHint}</p>
                      <ScorePills min={1} max={5} value={form.personalTouch} onChange={(v) => updateField("personalTouch", v)} />
                    </div>
                  </div>
                  <div>
                    <Textarea value={form.stayNotes} onChange={(e) => updateField("stayNotes", e.target.value)} placeholder={t.stayNotesPlaceholder} />
                  </div>
                </Section>

                {/* 06 — Your Stay */}
                <Section
                  eyebrow="06"
                  title={t.teamPropertyTitle}
                  subtitle={t.teamPropertySubtitle || undefined}
                >
                  <div>
                    <Label>{t.propertyRatingLabel}</Label>
                    <ScorePills min={1} max={5} value={form.propertyRating} onChange={(v) => updateField("propertyRating", v)} />
                  </div>
                  <div>
                    <Label>{t.amenitiesLabel}</Label>
                    <Textarea value={form.amenities} onChange={(e) => updateField("amenities", e.target.value)} placeholder={t.amenitiesPlaceholder} />
                  </div>
                  <div>
                    <Label>{t.propertyNotesLabel}</Label>
                    <Textarea value={form.propertyNotes} onChange={(e) => updateField("propertyNotes", e.target.value)} placeholder={t.propertyNotesPlaceholder} />
                  </div>
                </Section>
              </div>
            )}
          </section>

          {/* Review — only shown for route 2 (hasn't left review yet) */}
          {!hasReview && (() => {
            const cityUpper = String(preDestination || "").toUpperCase();
            const isMexico = cityUpper.includes("CDMX") || cityUpper.includes("TUL") || cityUpper.includes("TULUM") || cityUpper.includes("MEXICO") || cityUpper.includes("MÉXICO");
            const reviewUrl = isMexico
              ? "https://share.google/UvyICj95CeOsw7VgN"
              : "https://www.tripadvisor.com/UserReviewEdit-g297476-d17750092-Two_Travel-Cartagena_Cartagena_District_Bolivar_Department.html";
            const reviewLabel = isMexico
              ? (lang === "es" ? "Dejar una reseña en Google" : "Leave a review on Google")
              : t.reviewButton;
            return (
              <section className="rounded-[28px] border-2 border-amber-200 bg-amber-50 p-6 shadow-sm">
                <p className="text-[10px] uppercase tracking-[0.28em] text-amber-500">⭐ Review</p>
                <h2 className="mt-2 text-2xl font-semibold tracking-tight text-stone-800">{t.reviewTitle}</h2>
                <p className="mt-2 text-sm text-stone-500">{t.reviewSubtitle}</p>
                <a
                  href={reviewUrl}
                  target="_blank" rel="noreferrer"
                  className="mt-4 inline-block rounded-full bg-amber-500 px-5 py-3 text-sm font-semibold text-white transition hover:opacity-90"
                >
                  {reviewLabel}
                </a>
              </section>
            );
          })()}

          <div className="sticky bottom-4 z-20">
            <div className="rounded-[24px] border border-stone-200 bg-white p-4 shadow-sm">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-semibold text-stone-800">{t.readySubmit}</p>
                  <p className="text-xs text-stone-500">{t.readySubmitSubtitle}</p>
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-full bg-stone-800 px-6 py-3 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                >
                  {saving ? t.saving : t.submit}
                </button>
              </div>
            </div>
          </div>
        </form>
        )}
      </div>
    </div>
  );
}
const GAS_URL = import.meta.env.VITE_GAS_URL;
const JUNIOR_CONCIERGES_BY_CITY = {
  cartagena: ["Yosayro"],
  default:   [],
};
function juniorListForCity(cityCode) {
  const c = (cityCode || "").toLowerCase();
  if (c.includes("ctg") || c.includes("cartagena")) return JUNIOR_CONCIERGES_BY_CITY.cartagena;
  return JUNIOR_CONCIERGES_BY_CITY.default;
}
const CITY_LABELS_D = { cartagena:"Cartagena", ctg:"Cartagena", medellin:"Medellín", medellín:"Medellín", mde:"Medellín", bogota:"Bogotá", bogotá:"Bogotá", bog:"Bogotá", barranquilla:"Barranquilla", baq:"Barranquilla", santamarta:"Santa Marta", smr:"Santa Marta", cdmx:"Mexico City", "mexico city":"Mexico City", "ciudad de mexico":"Mexico City", "ciudad de méxico":"Mexico City", tulum:"Tulum", tul:"Tulum", "los cabos":"Los Cabos", cabos:"Los Cabos", cab:"Los Cabos" };

function cityLabel(code) {
  if (!code) return "";
  return CITY_LABELS_D[code.toLowerCase().trim()] || code;
}

function parseCity(k) {
  const raw = String(k.city || "").trim();
  const parts = raw.split(",").map(s => s.trim()).filter(Boolean);
  return { city1: parts[0] || "", city2: k.city2 || parts[1] || "" };
}

function fmtDateShort(s) {
  if (!s) return "";
  try { return new Date(s + "T12:00:00").toLocaleDateString("es", { day:"numeric", month:"short" }); }
  catch { return s; }
}

function parseDrinkSummary(k) {
  try {
    if (!k.drinkOrderJson) return null;
    const d = JSON.parse(k.drinkOrderJson);
    const lines = [];
    ["house","boat"].forEach(loc => {
      if (!d[loc]) return;
      const locLabel = loc === "house" ? "Casa" : "Bote";
      const cats = Array.isArray(d[loc]) ? d[loc] : [];
      cats.forEach(cat => {
        (cat.items || []).forEach(it => {
          const qty = Number(it.qty || 0);
          if (qty > 0) lines.push(`${it.name || it.label} *x ${qty}* (${locLabel})`);
        });
      });
    });
    if (d.extra) lines.push(`Extras: ${d.extra}`);
    return lines.length ? lines.join(" · ") : null;
  } catch { return null; }
}
function parseCSVLineDash(line) {
  const out = []; let cur = "", inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { if (inQ && line[i+1] === '"') { cur += '"'; i++; } else inQ = !inQ; }
    else if (ch === ',' && !inQ) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur); return out;
}
function normalizeFlightNumDash(s) {
  if (!s) return ""; s = s.toUpperCase().replace(/\s+/g,"").replace(/[^A-Z0-9]/g,"");
  const m = s.match(/^([A-Z]{2,3})(\d{1,4}[A-Z]?)$/); if (!m) return s; return m[1]+" "+m[2];
}
function parseHSDateDash(s) {
  if (!s) return ""; const m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[1].padStart(2,"0")}-${m[2].padStart(2,"0")}`;
  const iso = s.match(/(\d{4})-(\d{2})-(\d{2})/); if (iso) return iso[0]; return s;
}
function DashboardImportModal({ kickoffId, guestName, onDone, onSaveField }) {
  const [preview, setPreview] = React.useState(null);
  const [error, setError] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const fileRef = React.useRef();

  function handleFile(file) {
    setError(""); setPreview(null);
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const text = e.target.result;
        const lines = text.trim().split(/\r?\n/);
        const sep = lines[0].includes("\t") ? "\t" : ",";
        const split = sep === "\t" ? l => l.split("\t") : parseCSVLineDash;
        const headers = split(lines[0]).map(h => h.replace(/^"|"$/g,"").trim());
        const rows = lines.slice(1).filter(l => l.trim()).map(line => {
          const vals = split(line); const obj = {};
          headers.forEach((h, i) => { obj[h] = (vals[i] || "").replace(/^"|"$/g,"").trim(); });
          return obj;
        });
        if (!rows.length) { setError("Sin datos"); return; }
        const g = h => rows[0][h] || "";
        const fmtPassDob = (s) => { if (!s) return ""; const d = String(s); const only = d.includes("T") ? d.slice(0,10) : d; try { return new Date(only+"T12:00:00").toLocaleDateString("es",{day:"numeric",month:"short",year:"numeric"}); } catch { return only; } };
        const passportLines = rows.map(r => {
          const name = [r["First Name"], r["Last Name"]].filter(Boolean).join(" ");
          const id = [r["ID Type"], r["ID Number"]].filter(Boolean).join(": ");
          const dob = r["Date of Birth"] ? "DOB " + fmtPassDob(r["Date of Birth"]) : "";
          const nat = r["Nationality"] || "";
          return [name, id, dob, nat].filter(Boolean).join(" · ");
        });
        const dietLines = rows.map(r => {
          const name = [r["First Name"], r["Last Name"]].filter(Boolean).join(" ");
          const food = r["Food Restrictions"] || "";
          const allergy = r["Allergies and/or Medical Conditions"] || "";
          if (!food && !allergy) return null;
          return name + ": " + [food, allergy].filter(Boolean).join(" / ");
        }).filter(Boolean);
        const arrMap = {};
        rows.forEach(r => {
          const fn = normalizeFlightNumDash(r["Arrival Flight Number"]);
          const dt = parseHSDateDash(r["Arrival Date"]);
          if (!fn && !dt) return;
          const key = fn + "|" + dt;
          if (!arrMap[key]) arrMap[key] = { flightNumber: fn, date: dt, names: [] };
          const nm = [r["First Name"], r["Last Name"]].filter(Boolean).join(" ");
          if (nm) arrMap[key].names.push(nm);
        });
        const depMap = {};
        rows.forEach(r => {
          const fn = normalizeFlightNumDash(r["Departure Flight Number"]);
          const dt = parseHSDateDash(r["Departure Date"]);
          if (!fn && !dt) return;
          const key = fn + "|" + dt;
          if (!depMap[key]) depMap[key] = { flightNumber: fn, date: dt, names: [] };
          const nm = [r["First Name"], r["Last Name"]].filter(Boolean).join(" ");
          if (nm) depMap[key].names.push(nm);
        });
        const arrivals = Object.values(arrMap).map(a => ({ flightNumber: a.flightNumber, date: a.date, time: "", name: a.names.join(", ") }));
        const departures = Object.values(depMap).map(d => ({ flightNumber: d.flightNumber, date: d.date, time: "", name: d.names.join(", ") }));
        const contactName = [g("Contact first name") || g("First Name"), g("Contact last name") || g("Last Name")].filter(Boolean).join(" ");
        const contactPhone = g("Mobile Phone Number");
        setPreview({ rows: rows.length, contactName, contactPhone, arrivals, departures, passportInfo: passportLines.join("\n"), dietInfo: dietLines.join("\n") });
      } catch(err) { setError("Error: " + err.message); }
    };
    reader.readAsText(file);
  }

  async function confirmImport() {
    if (!preview) return;
    setSaving(true);
    const updates = {};
    if (preview.passportInfo) updates.passportInfo = preview.passportInfo;
    if (preview.dietInfo) updates.dietInfo = preview.dietInfo;
    if (preview.contactPhone) updates.guestContact = preview.contactPhone;
    if (preview.arrivals.length) updates.arrivals = JSON.stringify(preview.arrivals);
    if (preview.departures.length) updates.departures = JSON.stringify(preview.departures);
    if (preview.contactName && !guestName) updates.guestName = preview.contactName;
    for (const [field, value] of Object.entries(updates)) { await onSaveField(kickoffId, field, value); }
    setSaving(false);
    onDone();
  }

  return (
    <div onClick={e => e.stopPropagation()} style={{ position:"fixed", inset:0, zIndex:9999, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div onClick={onDone} style={{ position:"absolute", inset:0, background:"rgba(0,0,0,0.4)" }} />
      <div style={{ position:"relative", background:"#fff", borderRadius:14, padding:24, minWidth:320, maxWidth:440, boxShadow:"0 8px 40px rgba(0,0,0,0.18)", zIndex:1 }}>
        <div style={{ fontWeight:700, fontSize:13, marginBottom:4 }}>📋 Importar Sheet HubSpot</div>
        <div style={{ fontSize:11, color:"#6b7280", marginBottom:16 }}>{guestName || kickoffId}</div>
        <label style={{ display:"flex", alignItems:"center", gap:8, cursor:"pointer", padding:"10px 14px", borderRadius:8, border:"2px dashed #fed7aa", background:"#fff7ed", marginBottom:12 }}>
          <span style={{ fontSize:16 }}>⬆</span>
          <span style={{ fontSize:12, color:"#92400e", fontWeight:500 }}>Subir CSV / TSV del pre-check-in</span>
          <input ref={fileRef} type="file" accept=".csv,.tsv,.txt" style={{ display:"none" }} onChange={e => e.target.files[0] && handleFile(e.target.files[0])} />
        </label>
        {error && <div style={{ fontSize:11, color:"#ef4444", marginBottom:10 }}>{error}</div>}
        {preview && (
          <div style={{ background:"#f9fafb", borderRadius:8, padding:12, marginBottom:14, fontSize:11, color:"#374151" }}>
            <div style={{ fontWeight:600, marginBottom:6 }}>{preview.rows} pasajero{preview.rows !== 1 ? "s" : ""}</div>
            {preview.contactName && <div><span style={{ color:"#9ca3af" }}>Contacto:</span> {preview.contactName}</div>}
            {preview.contactPhone && <div><span style={{ color:"#9ca3af" }}>Tel:</span> {preview.contactPhone}</div>}
            {preview.arrivals.length > 0 && <div><span style={{ color:"#9ca3af" }}>Llegadas:</span> {preview.arrivals.map(a => a.flightNumber + " " + a.date).join(" / ")}</div>}
            {preview.departures.length > 0 && <div><span style={{ color:"#9ca3af" }}>Salidas:</span> {preview.departures.map(d => d.flightNumber + " " + d.date).join(" / ")}</div>}
            {preview.passportInfo && <div style={{ marginTop:4, color:"#9ca3af", whiteSpace:"pre-wrap", fontSize:10, fontFamily:"monospace" }}>{preview.passportInfo}</div>}
          </div>
        )}
        <div style={{ display:"flex", gap:8 }}>
          {preview && <button onClick={confirmImport} disabled={saving} style={{ flex:1, padding:"8px 14px", borderRadius:8, background:"#ea580c", color:"#fff", border:"none", cursor:"pointer", fontSize:12, fontWeight:600 }}>{saving ? "Guardando…" : "Importar"}</button>}
          <button onClick={onDone} style={{ flex:1, padding:"8px 14px", borderRadius:8, border:"1px solid #e5e7eb", background:"#fff", cursor:"pointer", fontSize:12, color:"#6b7280" }}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}
function InlineSelect({ initialValue, options, onSave, style = {} }) {
  const [val, setVal] = React.useState(initialValue || "");
  return (
    <select value={val} onChange={e => { const v = e.target.value; setVal(v); onSave(v); }}
      style={{ fontSize:11, border:"1px solid #e5e7eb", borderRadius:6, padding:"2px 4px", background:"#fff", color:"#374151", cursor:"pointer", ...style }}>
      {options.map(o => <option key={o} value={o}>{o || "— Sin asignar —"}</option>)}
    </select>
  );
}

function MarketingCell({ kickoffId, value, onSave, saving }) {
  const [text, setText] = React.useState(value);
  const [aiLoading, setAiLoading] = React.useState(false);
  const organizeWithAI = async () => {
    if (aiLoading) return;
    setAiLoading(true);
    try {
      const context = text.trim() || "No hay notas aún.";
      const r = await fetch("/api/chat", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({
          systemOverride: "Eres un experto en marketing de viajes de lujo. El usuario te da notas crudas sobre un cliente y su viaje. Escribe 2-3 ideas de contenido para redes sociales (Instagram/Stories) sobre este cliente o su estadía, sin revelar datos privados. Máximo 6 líneas. Solo devuelve las ideas numeradas, sin introducción.",
          messages:[{role:"user", content:context}],
        }),
      });
      const d = await r.json();
      if (d.text) { setText(d.text); onSave(kickoffId, "marketingNotes", d.text); }
    } catch {}
    setAiLoading(false);
  };
  return (
    <div style={{ position:"relative", minWidth:180 }}>
      <textarea
        value={text}
        onChange={e => setText(e.target.value)}
        onBlur={e => { if (e.target.value !== value) onSave(kickoffId, "marketingNotes", e.target.value); }}
        rows={5}
        placeholder="Notas de marketing…"
        style={{ fontSize:11, border:"1px solid #e5e7eb", borderRadius:6, padding:"6px 8px", width:"100%", background:"#fff", boxSizing:"border-box", resize:"vertical", lineHeight:1.5, minHeight:90 }}
      />
      <div style={{ display:"flex", alignItems:"center", gap:6, marginTop:4 }}>
        <button onClick={organizeWithAI} disabled={aiLoading}
          style={{ fontSize:10, padding:"3px 8px", borderRadius:5, border:"1px solid #a78bfa", background:"#f5f3ff", color:"#7c3aed", cursor:"pointer", fontWeight:500, opacity: aiLoading ? 0.6 : 1 }}>
          {aiLoading ? "…" : "✨ Ideas IA"}
        </button>
        {saving && <span style={{ fontSize:9, color:"#9ca3af" }}>guardando…</span>}
      </div>
    </div>
  );
}
function PassportPopup({ passportInfo, dietInfo, guestName }) {
  const [open, setOpen] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const text = [passportInfo && `🛂 Pasaporte:\n${passportInfo}`, dietInfo && `🥗 Dieta/Alergias:\n${dietInfo}`].filter(Boolean).join("\n\n");
  const copy = () => { navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); };
  return (
    <div style={{ position:"relative", display:"inline-block" }}>
      <button onClick={() => setOpen(o => !o)} title={passportInfo ? "Ver pasaporte y dieta" : "Ver dieta y alergias"}
        style={{ fontSize:16, background:"none", border:"none", cursor:"pointer", padding:"2px 4px" }}>{passportInfo ? "🛂" : "🥗"}</button>
      {open && (
        <div style={{ position:"fixed", top:"50%", left:"50%", transform:"translate(-50%,-50%)", zIndex:9999, background:"#fff", border:"1px solid #e5e7eb", borderRadius:12, boxShadow:"0 8px 32px rgba(0,0,0,0.18)", padding:20, minWidth:280, maxWidth:400 }}>
          <div style={{ fontWeight:700, fontSize:13, color:"#111", marginBottom:12 }}>{guestName || "Cliente"}</div>
          {passportInfo && <div style={{ marginBottom:12 }}>
            <div style={{ fontSize:11, fontWeight:600, color:"#6b7280", marginBottom:4 }}>🛂 PASAPORTE / ID</div>
            <div style={{ fontSize:12, color:"#374151", whiteSpace:"pre-wrap", background:"#f9fafb", borderRadius:8, padding:"8px 10px" }}>{passportInfo}</div>
          </div>}
          {dietInfo && <div style={{ marginBottom:12 }}>
            <div style={{ fontSize:11, fontWeight:600, color:"#6b7280", marginBottom:4 }}>🥗 DIETA / ALERGIAS</div>
            <div style={{ fontSize:12, color:"#374151", whiteSpace:"pre-wrap", background:"#f9fafb", borderRadius:8, padding:"8px 10px" }}>{dietInfo}</div>
          </div>}
          <div style={{ display:"flex", gap:8, marginTop:4 }}>
            <button onClick={copy} style={{ flex:1, fontSize:11, padding:"6px 10px", borderRadius:7, border:"1px solid #e5e7eb", background:"#f9fafb", cursor:"pointer", color:"#374151" }}>
              {copied ? "✓ Copiado" : "Copiar"}
            </button>
            <button onClick={() => setOpen(false)} style={{ fontSize:11, padding:"6px 10px", borderRadius:7, border:"1px solid #e5e7eb", background:"#fff", cursor:"pointer", color:"#6b7280" }}>Cerrar</button>
          </div>
        </div>
      )}
      {open && <div onClick={() => setOpen(false)} style={{ position:"fixed", inset:0, zIndex:9998 }} />}
    </div>
  );
}
function OrderCell({ summary, at, empty = "—", fullText, icon = "✅" }) {
  const [open, setOpen] = React.useState(false);
  if (!summary) return (
    <span style={{ color:"#d1d5db", fontSize:16, cursor:"default" }} title="Pendiente">⏰</span>
  );
  const copyText = fullText || summary;
  // Render summary with bold quantities (*x N* → <strong>x N</strong>)
  const renderSummary = (text) => text ? text.split(/(\*[^*]+\*)/).map((part, k) =>
    /^\*[^*]+\*$/.test(part) ? <strong key={k}>{part.slice(1,-1)}</strong> : part
  ) : null;
  return (
    <div style={{ position:"relative" }}>
      <button
        onClick={() => setOpen(v => !v)}
        title="Ver pedido completo"
        style={{ fontSize:18, background:"none", border:"none", cursor:"pointer", padding:"2px 4px", lineHeight:1 }}
      >{icon}</button>
      {open && (
        <div style={{ position:"fixed", inset:0, zIndex:9998, background:"rgba(0,0,0,0.5)", display:"flex", alignItems:"center", justifyContent:"center", padding:16 }} onClick={() => setOpen(false)}>
          <div onClick={e => e.stopPropagation()} style={{
            background:"#fff", borderRadius:20, boxShadow:"0 16px 64px rgba(0,0,0,.25)",
            width:"min(720px, 96vw)", maxHeight:"88vh", display:"flex", flexDirection:"column",
          }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"18px 24px", borderBottom:"1px solid #f3f4f6", flexShrink:0 }}>
              <span style={{ fontSize:14, fontWeight:700, color:"#111" }}>🛒 Pedido completo</span>
              <button onClick={() => setOpen(false)} style={{ border:"none", background:"none", cursor:"pointer", color:"#9ca3af", fontSize:20, lineHeight:1, padding:"0 4px" }}>✕</button>
            </div>
            <div style={{ padding:"16px 24px", overflowY:"auto", flex:1, display:"flex", flexDirection:"column", gap:12 }}>
              {(fullText || summary).split(/\n{2,}|\n(?=\*?(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat|Dom|Lun|Mar|Mié|Jue|Vie|Sáb)\s+\d)/).map((block, i) => {
                const lines = block.trim().split("\n");
                const isHeader = lines[0] && /^(☕|🍹|🛒|[A-Z]|[A-ZÁÉÍÓÚ]|\*|Vie|Lun|Mar|Mié|Jue|Sáb|Dom|Mon|Tue|Wed|Thu|Fri|Sat|Sun)/.test(lines[0].trim());
                const renderLine = (text) => text ? text.split(/(\*[^*]+\*)/).map((part, k) =>
                  /^\*[^*]+\*$/.test(part) ? <strong key={k}>{part.slice(1,-1)}</strong> : part
                ) : " ";
                return (
                  <div key={i} style={{ background: isHeader ? "#f9fafb" : "#fff", borderRadius:10, padding:"12px 14px", border:"1px solid #f0f0f0" }}>
                    {lines.map((line, j) => (
                      <div key={j} style={{ fontSize:13, color: j===0 && isHeader ? "#111" : "#374151", fontWeight: j===0 && isHeader ? 600 : 400, lineHeight:1.7 }}>
                        {renderLine(line)}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
            {at && (
              <div style={{ fontSize:11, color:"#9ca3af", padding:"10px 24px", borderTop:"1px solid #f3f4f6", flexShrink:0 }}>
                📅 Enviado: <b>{fmtOrderAt(at)}</b>
              </div>
            )}
            <div style={{ padding:"14px 24px", borderTop:"1px solid #f3f4f6", flexShrink:0 }}>
              <button
                onClick={() => { navigator.clipboard.writeText(copyText).catch(()=>{}); setOpen(false); }}
                style={{ width:"100%", background:"#111827", color:"#fff", border:"none", borderRadius:10, padding:"11px 16px", fontSize:13, fontWeight:600, cursor:"pointer" }}
              >📋 Copiar lista completa</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
function BoatDayCell({ kickoffId, boatName: initBoatName, boatDay: initBoatDay, boatProvider: initProvider, dock: initDock, boatNote: initNote, boatDepartureTime: initDepTime, boatNotes: initNotes, arrivalDate, departureDate, onSave }) {
  const parse = v => { try { return JSON.parse(v||"{}"); } catch { return {}; } };
  const [open, setOpen] = React.useState(false);
  // Direct GAS fields are authoritative
  const [fecha,    setFecha]    = React.useState(initBoatDay  || "");
  const [nombre,   setNombre]   = React.useState(initBoatName || "");
  const [proveedor,setProveedor]= React.useState(initProvider || "");
  const [muelle,   setMuelle]   = React.useState(initDock     || "");
  const [hora,     setHora]     = React.useState(initDepTime  || "");
  const [nota,     setNota]     = React.useState(initNote     || "");

  // Sync state from props when dialog is closed — handles external edits (Operaciones, broadcasts)
  React.useEffect(() => {
    if (open) return;
    setFecha(initBoatDay  || "");
    setNombre(initBoatName || "");
    setProveedor(initProvider || "");
    setMuelle(initDock     || "");
    setHora(initDepTime    || "");
    setNota(initNote       || "");
  }, [initBoatDay, initBoatName, initProvider, initDock, initDepTime, initNote]);

  const hasData = fecha || nombre || proveedor || muelle || hora || nota;

  const save = () => {
    const data = { fecha, nombre, proveedor, muelle, hora, nota };
    onSave(kickoffId, "boatNotes",        JSON.stringify(data));
    onSave(kickoffId, "boatDay",          fecha);
    onSave(kickoffId, "boatName",         nombre);
    onSave(kickoffId, "boatProvider",     proveedor);
    onSave(kickoffId, "dock",             muelle);
    onSave(kickoffId, "boatDepartureTime",hora);
    onSave(kickoffId, "boatNote",         nota);
  };

  return (
    <div>
      <button onClick={() => setOpen(true)} style={{ fontSize:11, padding:"4px 8px", borderRadius:6, border:"1px solid #e5e7eb", background: hasData ? "#f0f9ff" : "#fff", cursor:"pointer", color: hasData ? "#0369a1" : "#9ca3af", fontWeight: hasData ? 600 : 400, textAlign:"left", maxWidth:160, display:"block" }}>
        {hasData ? (
          <span>
            <span style={{display:"block", fontWeight:700}}>🛥 {nombre || "Boat Day"}</span>
            {fecha && <span style={{display:"block", fontSize:10, color:"#6b7280"}}>{fecha}</span>}
            {hora && <span style={{display:"block", fontSize:10, color:"#6b7280"}}>🕐 {hora}</span>}
            {muelle && <span style={{display:"block", fontSize:10, color:"#0369a1"}}>⚓ {muelle}</span>}
            {proveedor && <span style={{display:"block", fontSize:10, color:"#6b7280"}}>{proveedor}</span>}
          </span>
        ) : "🛥 —"}
      </button>
      {open && (
        <div style={{ position:"fixed", inset:0, zIndex:9998, background:"rgba(0,0,0,0.45)", display:"flex", alignItems:"center", justifyContent:"center", padding:16 }} onClick={() => setOpen(false)}>
          <div onClick={e => e.stopPropagation()} style={{ background:"#fff", borderRadius:16, boxShadow:"0 12px 48px rgba(0,0,0,.2)", width:"min(480px,96vw)", overflow:"hidden" }}>
            <div style={{ background:"#f0f9ff", padding:"14px 20px", borderBottom:"1px solid #bae6fd", display:"flex", alignItems:"center", justifyContent:"space-between" }}>
              <span style={{ fontWeight:700, fontSize:13, color:"#0369a1" }}>🛥 Boat Day</span>
              <button onClick={() => setOpen(false)} style={{ border:"none", background:"none", cursor:"pointer", color:"#9ca3af", fontSize:18 }}>✕</button>
            </div>
            <div style={{ padding:20, display:"flex", flexDirection:"column", gap:12 }}>
              {[
                { label:"Fecha", value:fecha, set:setFecha, type:"date", min:arrivalDate, max:departureDate },
                { label:"Nombre del bote", value:nombre, set:setNombre, placeholder:"Sea Star…" },
                { label:"Hora de salida", value:hora, set:setHora, type:"time" },
                { label:"Muelle", value:muelle, set:setMuelle, placeholder:"Club Náutico…" },
                { label:"Proveedor", value:proveedor, set:setProveedor, placeholder:"Empresa o contacto…" },
              ].map(({ label, value, set, type, placeholder, min, max }) => (
                <div key={label}>
                  <label style={{ fontSize:10, fontWeight:700, color:"#6b7280", textTransform:"uppercase", letterSpacing:".06em", display:"block", marginBottom:4 }}>{label}</label>
                  <input type={type||"text"} value={value} onChange={e => set(e.target.value)}
                    placeholder={placeholder||""} min={min||""} max={max||""}
                    style={{ width:"100%", fontSize:12, border:"1px solid #e5e7eb", borderRadius:8, padding:"7px 10px", boxSizing:"border-box", background:"#f9fafb" }} />
                </div>
              ))}
              <div>
                <label style={{ fontSize:10, fontWeight:700, color:"#6b7280", textTransform:"uppercase", letterSpacing:".06em", display:"block", marginBottom:4 }}>Nota (aparece en el itinerario)</label>
                <textarea value={nota} onChange={e => setNota(e.target.value)} rows={3}
                  placeholder="Detalles adicionales para el cliente…"
                  style={{ width:"100%", fontSize:12, border:"1px solid #e5e7eb", borderRadius:8, padding:"7px 10px", boxSizing:"border-box", background:"#f9fafb", resize:"vertical", lineHeight:1.5 }} />
              </div>
              <button onClick={() => { save(); setOpen(false); }}
                style={{ width:"100%", background:"#0369a1", color:"#fff", border:"none", borderRadius:9, padding:"10px", fontSize:13, fontWeight:700, cursor:"pointer", marginTop:4 }}>
                Guardar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
function orderStatus(k) {
  const drinkSummary = parseDrinkSummary(k) || (k.drinkOrder ? k.drinkOrder.slice(0,80) : null);
  const grocerySummary = (() => {
    if (!k.groceryOrderJson && !k.groceryOrder) return null;
    try {
      const g = JSON.parse(k.groceryOrderJson || "{}");
      const items = Object.entries(g.checked || {}).filter(([,v])=>v).map(([k])=>k);
      if (g.others) items.push(g.others.slice(0,40));
      return items.slice(0,4).join(", ") || "✅ Pedido enviado";
    } catch { return k.groceryOrder ? k.groceryOrder.slice(0,60) : "✅"; }
  })();
  const breakfastSummary = (() => {
    if (!k.breakfastOrderJson && !k.breakfastOrder) return null;
    try {
      const b = JSON.parse(k.breakfastOrderJson || "{}");
      const dayOrders = Array.isArray(b.dayOrders) ? b.dayOrders : [];
      if (!dayOrders.length) return "✅ Pedido";
      const MENU_LABELS = { traditional: "Menú Típico", american: "Menú Americano", healthy: "Saludable" };
      const selected = new Set();
      let noBfDays = 0;
      dayOrders.forEach(order => {
        if (order.status === "no-breakfast") { noBfDays++; return; }
        ["traditional","american","healthy"].forEach(id => {
          const cat = order[id];
          if (!cat) return;
          if (cat.full) selected.add(MENU_LABELS[id]);
          else Object.entries(cat.checked || {}).filter(([,v])=>v).forEach(([name])=>selected.add(name));
        });
      });
      const arr = [...selected].slice(0,3);
      const noBfLabel = noBfDays > 0 ? `Sin desayuno ${noBfDays}d` : null;
      const parts = [...arr, ...(noBfLabel ? [noBfLabel] : [])];
      return parts.length ? parts.join(", ") : "✅ Pedido";
    } catch { return k.breakfastOrder ? k.breakfastOrder.slice(0,60) : "✅"; }
  })();
  const breakfastAt = k.breakfastOrderAt || null;
  return { drinkSummary, grocerySummary, breakfastSummary, breakfastAt };
}

function lastClientOrder(k) {
  const candidates = [];
  if (k.drinkOrderAt)     candidates.push({ label: "🍹 Bebidas",   at: k.drinkOrderAt });
  if (k.groceryOrderAt)   candidates.push({ label: "🛒 Mercado",   at: k.groceryOrderAt });
  if (k.breakfastOrderAt) candidates.push({ label: "☕ Desayuno",  at: k.breakfastOrderAt });
  if (!candidates.length) return null;
  candidates.sort((a, b) => new Date(b.at) - new Date(a.at));
  return candidates[0];
}

function fmtOrderAt(at) {
  if (!at) return "";
  const d = new Date(at);
  return d.toLocaleDateString("es-CO", { day:"numeric", month:"short" }) + " · " +
         d.toLocaleTimeString("es-CO", { hour:"2-digit", minute:"2-digit" });
}

// ── Weekly platform update log (super-admin only) ─────────────────────────
const UPDATES = [
  {
    week: "30 sep – 8 oct 2026",
    areas: [
      {
        icon: "📊", name: "Dashboard", items: [
          { tag: "nuevo",  text: 'Status "Activo" agregado al panel y filtros' },
          { tag: "mejora", text: "Columnas del dashboard con ancho mínimo" },
          { tag: "nuevo",  text: "Columnas Grocery Process e Invoice Process (NEW / OLD)" },
          { tag: "mejora", text: 'Botón "Ver Sheet" ya no parte el texto' },
        ],
      },
      {
        icon: "✏️", name: "Itinerario — Editor", items: [
          { tag: "nuevo",  text: "Vista previa de foto al agregar ítem nuevo" },
          { tag: "fix",    text: "Estado inicial de ítems nuevos corregido a Borrador (⬜)" },
          { tag: "nuevo",  text: "Botón ⎘ Duplicar en cada ítem del itinerario" },
          { tag: "nuevo",  text: "Notas con formato rico — toolbar B / I / U / Resaltado" },
          { tag: "mejora", text: "Botón 'Guardar itinerario' duplicado eliminado del canvas" },
        ],
      },
      {
        icon: "🖨️", name: "Itinerario — Vista Cliente", items: [
          { tag: "nuevo",  text: "Badge ◯ Borrador en ítems sin confirmar" },
          { tag: "mejora", text: "Bloque de transporte muestra Pasajeros y Notas" },
          { tag: "mejora", text: 'Badge "Confirmado por X" ahora es azul (distinto del verde de confirmación)' },
          { tag: "nuevo",  text: "Hora de vuelo editable en modo edición cuando no hay datos en vivo" },
          { tag: "nuevo",  text: "Vuelos reordenables con flechas ↑↓ dentro del día" },
          { tag: "mejora", text: "Bloque de vuelos con scroll horizontal en pantallas chicas" },
        ],
      },
      {
        icon: "🔐", name: "Accesos", items: [
          { tag: "acceso", text: "Giulia agregada como Super Admin con acceso a KPIs" },
        ],
      },
    ],
  },
];

const TAG_STYLE = {
  nuevo:  { bg: "#edf7f2", color: "#2d7a56" },
  mejora: { bg: "#eef2fb", color: "#2353a4" },
  fix:    { bg: "#fdf6e8", color: "#b8913a" },
  acceso: { bg: "#f3f0fa", color: "#6547a8" },
};

function WeeklyUpdates() {
  return (
    <div style={{ maxWidth: 700, paddingBottom: 40 }}>
      <div style={{ marginBottom: 28 }}>
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".1em", textTransform: "uppercase", color: "var(--text-3)", marginBottom: 6 }}>
          Plataforma · Two Travel
        </div>
        <h2 style={{ fontSize: 22, fontWeight: 700, color: "var(--text-1)", margin: 0 }}>
          Actualizaciones semanales
        </h2>
      </div>

      {UPDATES.map((update, ui) => (
        <div key={ui} style={{ marginBottom: 36 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 20, paddingBottom: 10, borderBottom: "2px solid var(--text-1)" }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text-1)" }}>Semana {update.week}</span>
            <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--text-3)", background: "var(--border)", padding: "2px 10px", borderRadius: 20 }}>
              {update.areas.reduce((s, a) => s + a.items.length, 0)} cambios
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            {update.areas.map((area, ai) => (
              <div key={ai}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                  <span style={{ fontSize: 14 }}>{area.icon}</span>
                  <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: "var(--text-3)" }}>
                    {area.name}
                  </span>
                  <span style={{ fontSize: 10, color: "var(--text-3)", background: "var(--border)", padding: "1px 7px", borderRadius: 20, marginLeft: "auto" }}>
                    {area.items.length}
                  </span>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  {area.items.map((item, ii) => {
                    const ts = TAG_STYLE[item.tag] || TAG_STYLE.mejora;
                    return (
                      <div key={ii} style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "10px 14px", display: "flex", alignItems: "flex-start", gap: 10 }}>
                        <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".06em", textTransform: "uppercase", padding: "3px 7px", borderRadius: 4, background: ts.bg, color: ts.color, flexShrink: 0, marginTop: 1 }}>
                          {item.tag}
                        </span>
                        <span style={{ fontSize: 13, color: "var(--text-1)", lineHeight: 1.5 }}>{item.text}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function ClientesTable({ kickoffs, loading }) {
  const [cityFilter, setCityFilter] = useState("all");
  const [conciergeFilter, setConciergeFilter] = useState("all");
  const [period, setPeriod] = useState("all");
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState({});

  // Expand multi-city kickoffs into multiple rows (skip system/internal entries)
  const rows = React.useMemo(() => {
    const result = [];
    kickoffs.forEach(k => {
      // Skip system entries and rows with no name at all
      if (!k.id || /^(__kpi|qb_tok|__sys|_internal)/i.test(k.id)) return;
      if (!k.guestName?.trim() && !k.tripName?.trim()) return;
      const { city1, city2 } = parseCity(k);
      result.push({ ...k, _rowCity: city1, _rowArrival: k.arrivalDate, _rowDeparture: k.departureDate });
      if (city2 || k.arrivalDate2 || k.accommodationName2) {
        result.push({ ...k, _rowCity: city2, _rowArrival: k.arrivalDate2, _rowDeparture: k.departureDate2, _isCity2: true });
      }
    });
    return result;
  }, [kickoffs]);

  const now = new Date();
  const filtered = rows.filter(r => {
    if (cityFilter !== "all") {
      if (normCity(r._rowCity) !== cityFilter) return false;
    }
    if (period !== "all") {
      if (!r._rowArrival) return false;
      const arr = new Date(String(r._rowArrival).slice(0,10) + "T12:00:00");
      if (isNaN(arr)) return false;
      if (period === "week") {
        const day = now.getDay() || 7;
        const weekStart = new Date(now); weekStart.setDate(now.getDate() - day + 1); weekStart.setHours(0,0,0,0);
        const weekEnd = new Date(weekStart); weekEnd.setDate(weekStart.getDate() + 6); weekEnd.setHours(23,59,59,999);
        if (arr > weekEnd) return false; // arrives after this week
        if (r._rowDeparture) {
          const dep = new Date(String(r._rowDeparture).slice(0,10) + "T12:00:00");
          if (!isNaN(dep) && dep < weekStart) return false; // already left before this week
        }
      }
      if (period === "month") {
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
        const monthEnd   = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
        if (arr > monthEnd) return false;
        if (r._rowDeparture) {
          const dep = new Date(String(r._rowDeparture).slice(0,10) + "T12:00:00");
          if (!isNaN(dep) && dep < monthStart) return false;
        } else {
          if (arr < monthStart) return false;
        }
      }
    }
    if (conciergeFilter !== "all") {
      const c = r.assignedConciergeName || r.concierge || "";
      const names = c.split(",").map(s => s.trim());
      if (!names.includes(conciergeFilter)) return false;
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const name = (r.guestName || r.tripName || "").toLowerCase();
      if (!name.includes(q)) return false;
    }
    return true;
  }).sort((a, b) => {
    // Primary: most recently edited/created first (lastModified > createdAt > created_at)
    const da = new Date(a.lastModified || a.createdAt || a.created_at || 0).getTime();
    const db = new Date(b.lastModified || b.createdAt || b.created_at || 0).getTime();
    if (db !== da) return db - da;
    // Secondary: earliest arrival date first
    const aa = a._rowArrival ? new Date(String(a._rowArrival).slice(0,10)+"T12:00:00").getTime() : Infinity;
    const ab = b._rowArrival ? new Date(String(b._rowArrival).slice(0,10)+"T12:00:00").getTime() : Infinity;
    return aa - ab;
  });

  // Normalize city codes: "ctg"/"cartagena" → "cartagena", "mde"/"medellin" → "medellin", etc.
  function normCity(raw) {
    const c = (raw||"").toLowerCase().trim();
    if (c === "ctg" || c === "cartagena") return "cartagena";
    if (c === "mde" || c === "medellin" || c === "medellín") return "medellin";
    if (c === "bog" || c === "bogota" || c === "bogotá") return "bogota";
    if (c === "baq" || c === "barranquilla") return "barranquilla";
    if (c === "smr" || c === "santamarta" || c === "santa marta") return "santamarta";
    if (c === "cdmx" || c === "mexico city" || c === "ciudad de mexico" || c === "ciudad de méxico") return "cdmx";
    if (c === "tul" || c === "tulum") return "tulum";
    if (c === "los cabos" || c === "cabos" || c === "loscabos" || c === "cab") return "los cabos";
    return "";
  }
  const cities = ["all", ...Array.from(new Set(rows.map(r => normCity(r._rowCity)).filter(Boolean)))];
  const concierges = ["all", ...Array.from(new Set(
    rows.flatMap(r => (r.assignedConciergeName || r.concierge || "")
      .split(",").map(s => s.trim()).filter(s => s && !/^\d{5,}/.test(s))
    )
  ))];

  async function saveField(kickoffId, field, value) {
    setSaving(s => ({ ...s, [kickoffId + field]: true }));
    try {
      await updateKickoffInSheet(kickoffId, { [field]: value });
    } catch(e) { console.error(e); }
    setSaving(s => ({ ...s, [kickoffId + field]: false }));
  }

  const CITY_BG   = { cartagena:"#dbeafe", medellin:"#dcfce7", cdmx:"#ffedd5", tulum:"#ccfbf1", "los cabos":"#fce7f3", bogota:"#f3e8ff" };
  const CITY_FG   = { cartagena:"#1d4ed8", medellin:"#16a34a", cdmx:"#ea580c", tulum:"#0f766e", "los cabos":"#9d174d", bogota:"#7c3aed" };

  const thStyle = { fontSize:10, fontWeight:700, textTransform:"uppercase", letterSpacing:"0.08em", color:"#6b7280", padding:"4px 6px", background:"#f9fafb", borderBottom:"1px solid #e5e7eb", whiteSpace:"nowrap", textAlign:"left" };
  const tdStyle = { fontSize:11, padding:"4px 6px", borderBottom:"1px solid #f3f4f6", verticalAlign:"middle" };

  const pillStyle = (active, norm) => ({
    fontSize:11, padding:"4px 10px", borderRadius:99, border:"1px solid", cursor:"pointer",
    background: active ? (norm && CITY_BG[norm] ? CITY_BG[norm] : "#111") : "#fff",
    color: active ? (norm && CITY_FG[norm] ? CITY_FG[norm] : "#fff") : "#555",
    borderColor: active ? (norm && CITY_FG[norm] ? CITY_FG[norm] : "#111") : "#ddd",
  });

  return (
    <div>
      {/* Filters */}
      <div style={{ display:"flex", gap:8, marginBottom:8, flexWrap:"wrap", alignItems:"center" }}>
        <span style={{ fontSize:11, color:"#6b7280", fontWeight:600 }}>Ciudad:</span>
        {cities.map(c => (
          <button key={c} onClick={() => setCityFilter(c)} style={pillStyle(cityFilter===c, c)}>
            {c === "all" ? "Todas" : cityLabel(c)}
          </button>
        ))}
        <span style={{ fontSize:11, color:"#6b7280", fontWeight:600, marginLeft:8 }}>Período:</span>
        {[["all","Todo"],["week","Esta semana"],["month","Este mes"]].map(([v,l]) => (
          <button key={v} onClick={() => setPeriod(v)}
            style={{ fontSize:11, padding:"4px 10px", borderRadius:99, border:"1px solid", cursor:"pointer",
              background: period===v ? "#111" : "#fff",
              color: period===v ? "#fff" : "#555",
              borderColor: period===v ? "#111" : "#ddd" }}>
            {l}
          </button>
        ))}
      </div>
      <div style={{ display:"flex", gap:8, marginBottom:12, flexWrap:"wrap", alignItems:"center" }}>
        <span style={{ fontSize:11, color:"#6b7280", fontWeight:600 }}>Concierge:</span>
        {concierges.map(c => (
          <button key={c} onClick={() => setConciergeFilter(c)}
            style={{ fontSize:11, padding:"4px 10px", borderRadius:99, border:"1px solid", cursor:"pointer",
              background: conciergeFilter===c ? "#111" : "#fff",
              color: conciergeFilter===c ? "#fff" : "#555",
              borderColor: conciergeFilter===c ? "#111" : "#ddd" }}>
            {c === "all" ? "Todas" : c.split(" ")[0]}
          </button>
        ))}
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="🔍 Buscar cliente…"
          style={{ fontSize:11, padding:"4px 10px", borderRadius:99, border:"1px solid #ddd", outline:"none", background:"#fff", color:"#111", minWidth:160 }}
        />
        <span style={{ fontSize:11, color:"#9ca3af", marginLeft:"auto" }}>{filtered.length} clientes</span>
      </div>

      {loading && <p style={{ fontSize:13, color:"#9ca3af", padding:24 }}>Cargando…</p>}

      {!loading && (
        <div style={{ overflowX:"auto", borderRadius:12, border:"1px solid #e5e7eb", background:"#fff" }}>
          <table style={{ width:"100%", borderCollapse:"collapse" }}>
            <thead>
              <tr>
                <th style={{ ...thStyle, minWidth:130 }}>Cliente</th>
                <th style={{ ...thStyle, minWidth:80 }}>Ciudad</th>
                <th style={{ ...thStyle, minWidth:120 }}>Fechas</th>
                <th style={{ ...thStyle, minWidth:40 }}>Pax</th>
                <th style={{ ...thStyle, minWidth:110 }}>Sr Concierge</th>
                <th style={{ ...thStyle, minWidth:110 }}>Jr Concierge</th>
                <th style={{ ...thStyle, minWidth:100 }}>Casa</th>
                <th style={{ ...thStyle, minWidth:90 }}>Check-in/out</th>
                <th style={{ ...thStyle, minWidth:120 }}>🛥 Boat Day</th>
                <th style={{ ...thStyle, minWidth:60 }}>Itinerario</th>
                <th style={{ ...thStyle, minWidth:80 }}>Reuniones</th>
                <th style={{ ...thStyle, minWidth:160 }}>📝 Notas</th>
                <th style={{ ...thStyle, minWidth:60 }}>🛂 Pasaporte</th>
                <th style={{ ...thStyle, minWidth:60 }}>🥗 Dieta</th>
                <th style={{ ...thStyle, minWidth:80 }}>🛒 Grocery $</th>
                <th style={{ ...thStyle, minWidth:80 }}>☕ Desayuno</th>
                <th style={{ ...thStyle, minWidth:80 }}>🍹 Bebidas</th>
                <th style={{ ...thStyle, minWidth:80 }}>Compras</th>
                <th style={{ ...thStyle, minWidth:110 }}>Último pedido</th>
                <th style={{ ...thStyle, minWidth:80 }}>Grocery Process</th>
                <th style={{ ...thStyle, minWidth:80 }}>Invoice Process</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr><td colSpan={21} style={{ ...tdStyle, textAlign:"center", color:"#9ca3af", padding:32 }}>Sin clientes para este filtro.</td></tr>
              )}
              {filtered.map((r, i) => {
                const { drinkSummary, grocerySummary, breakfastSummary, breakfastAt } = orderStatus(r);
                const itinLink = `https://twotravelvip.com/?mode=itinerary&kickoffId=${r.id}&lang=${r.lang || "en"}`;
                const reunLink = `/?mode=reuniones&kickoffId=${r.id}`;
                const isSaving = (f) => saving[r.id + f];
                return (
                  <tr key={r.id + (r._isCity2 ? "_2" : "")} style={{ background: i%2===0?"#fff":"#fafafa" }}>
                    {/* 1. Cliente */}
                    <td style={tdStyle}>
                      <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                        <div>
                          <div style={{ fontWeight:600, color:"#111" }}>{r.guestName || r.tripName || "—"}</div>
                          {r.tripName && r.guestName && <div style={{ fontSize:10, color:"#9ca3af" }}>{r.tripName}</div>}
                        </div>
                      </div>
                    </td>
                    {/* 2. Ciudad */}
                    <td style={tdStyle}>
                      {(() => {
                        const norm = normCity(r._rowCity);
                        const label = cityLabel(norm) || cityLabel(r._rowCity) || "—";
                        const bg = CITY_BG[norm] || "#f3f4f6";
                        const fg = CITY_FG[norm] || "#374151";
                        return (
                          <span style={{ fontSize:11, padding:"2px 8px", borderRadius:99, background:bg, color:fg, fontWeight:500 }}>
                            {label}
                          </span>
                        );
                      })()}
                    </td>
                    {/* 3. Fechas */}
                    <td style={{ ...tdStyle, whiteSpace:"nowrap", color:"#6b7280" }}>
                      {fmtDateShort(r._rowArrival)}{r._rowDeparture ? ` → ${fmtDateShort(r._rowDeparture)}` : ""}
                    </td>
                    {/* 4. Pax */}
                    <td style={{ ...tdStyle, textAlign:"center" }}>{r.pax || r.groupSize || "—"}</td>
                    {/* 5. Sr Concierge — read-only; set from edit panel */}
                    <td style={tdStyle}>
                      <span style={{ fontSize:11, color: (r.assignedConcierge || r.assignedConciergeName || r.concierge) ? "#374151" : "#d1d5db" }}>
                        {r.assignedConcierge || r.assignedConciergeName || r.concierge || "—"}
                      </span>
                    </td>
                    {/* 6. Jr Concierge */}
                    {(() => {
                      const jrOpts = ["", ...juniorListForCity(r._rowCity)];
                      const cityCode = (r._rowCity || "").toLowerCase();
                      const hasBote = cityCode.includes("ctg") || cityCode.includes("cartagena") || cityCode.includes("mde") || cityCode.includes("medell");
                      return (
                        <td style={tdStyle}>
                          <div style={{ display:"flex", flexDirection:"column", gap:3 }}>
                            <div style={{ display:"flex", alignItems:"center", gap:4 }}>
                              <span style={{ fontSize:9, color:"#6d28d9", fontWeight:700, minWidth:28 }}>Grp</span>
                              <InlineSelect initialValue={r.juniorConcierge || (juniorListForCity(r._rowCity)[0] || "")} options={jrOpts} onSave={v => saveField(r.id, "juniorConcierge", v)} style={{ maxWidth:110 }} />
                            </div>
                            {hasBote && (
                              <div style={{ display:"flex", alignItems:"center", gap:4 }}>
                                <span style={{ fontSize:9, color:"#0369a1", fontWeight:700, minWidth:28 }}>Bote</span>
                                <InlineSelect initialValue={r.juniorBoat || (juniorListForCity(r._rowCity)[0] || "")} options={jrOpts} onSave={v => saveField(r.id, "juniorBoat", v)} style={{ maxWidth:110 }} />
                              </div>
                            )}
                          </div>
                        </td>
                      );
                    })()}
                    {/* 7. Casa */}
                    <td style={{ ...tdStyle, fontSize:11, color:"#374151", maxWidth:120 }}>
                      {r._isCity2 ? (r.accommodationName2 || <span style={{ color:"#d1d5db" }}>—</span>) : (r.accommodationName || <span style={{ color:"#d1d5db" }}>—</span>)}
                    </td>
                    {/* 8. Check-in/out */}
                    <td style={{ ...tdStyle, whiteSpace:"nowrap", color:"#6b7280", fontSize:11 }}>
                      {r.checkIn ? <div>In: {r.checkIn}</div> : null}
                      {r.checkOut ? <div>Out: {r.checkOut}</div> : null}
                      {!r.checkIn && !r.checkOut ? <span style={{ color:"#d1d5db" }}>—</span> : null}
                    </td>
                    {/* 9. Boat Day */}
                    <td style={tdStyle}>
                      {normCity(r._rowCity) === "cartagena"
                        ? <BoatDayCell kickoffId={r.id} boatDay={r.boatDay||""} boatName={r.boatName||""} boatProvider={r.boatProvider||""} dock={r.dock||""} boatNote={r.boatNote||""} boatDepartureTime={r.boatDepartureTime||""} boatNotes={r.boatNotes||""} arrivalDate={r.arrivalDate||""} departureDate={r.departureDate||""} onSave={saveField} />
                        : <span style={{ color:"#d1d5db", fontSize:11 }}>—</span>}
                    </td>
                    {/* 10. Itinerario */}
                    <td style={tdStyle}>
                      <a href={itinLink} target="_blank" rel="noreferrer"
                        style={{ fontSize:11, color:"#2563eb", textDecoration:"none", fontWeight:500 }}>
                        Ver →
                      </a>
                    </td>
                    {/* 11. Reuniones */}
                    <td style={tdStyle}>
                      <a href={reunLink} target="_blank" rel="noreferrer"
                        style={{ fontSize:11, color:"#7c3aed", textDecoration:"none", fontWeight:500 }}>
                        Reuniones →
                      </a>
                    </td>
                    {/* 12. Notas */}
                    <td style={tdStyle}>
                      <textarea
                        defaultValue={r.internalNotes || ""}
                        onBlur={e => { const v = e.target.value.trim(); if (v !== (r.internalNotes||"").trim()) saveField(r.id, "internalNotes", v); }}
                        placeholder="Notas…"
                        rows={2}
                        style={{ width:"100%", fontSize:11, border:"1px solid #e5e7eb", borderRadius:6, padding:"4px 6px", resize:"vertical", background:"#fafafa", color:"#374151", lineHeight:1.4, boxSizing:"border-box" }}
                      />
                    </td>
                    {/* 13. Pasaporte */}
                    <td style={{ ...tdStyle, textAlign:"center" }}>
                      {(() => {
                        let ciResps = [];
                        try { ciResps = JSON.parse(r.checkInResponses || "[]"); } catch {}
                        const fmtDob = (s) => { if (!s) return ""; const d = String(s); const only = d.includes("T") ? d.slice(0,10) : d; try { return new Date(only+"T12:00:00").toLocaleDateString("es",{day:"numeric",month:"short",year:"numeric"}); } catch { return only; } };
                        const withPassport = ciResps.filter(c => c.idType || c.idNumber);
                        const passportText = withPassport.length
                          ? withPassport.map(c => {
                              const name = [c.firstName, c.lastName].filter(Boolean).join(" ");
                              const idStr = [c.idType && `${c.idType}:`, c.idNumber].filter(Boolean).join(" ");
                              const dobStr = c.dob ? `DOB: ${fmtDob(c.dob)}` : "";
                              const natStr = c.nationality ? `Nat: ${c.nationality}` : "";
                              return [name, idStr, dobStr, natStr].filter(Boolean).join(" · ");
                            }).join("\n")
                          : (r.passportInfo || "");
                        return passportText
                          ? <PassportPopup passportInfo={passportText} dietInfo="" guestName={r.guestName || r.tripName} />
                          : <span style={{ color:"#d1d5db" }}>—</span>;
                      })()}
                    </td>
                    {/* 14. Dieta */}
                    <td style={{ ...tdStyle, textAlign:"center" }}>
                      {(() => {
                        let ciResps = [];
                        try { ciResps = JSON.parse(r.checkInResponses || "[]"); } catch {}
                        const withDiet = ciResps.filter(c => c.foodRestrictions || c.allergies);
                        if (withDiet.length) {
                          const dietText = withDiet.map(c => {
                            const name = [c.firstName, c.lastName].filter(Boolean).join(" ");
                            const restriction = [c.foodRestrictions, c.allergies].filter(Boolean).join(" / ");
                            return name ? `${name}: ${restriction}` : restriction;
                          }).join("\n");
                          return <PassportPopup passportInfo="" dietInfo={dietText} guestName={r.guestName || r.tripName} />;
                        }
                        const food = r.foodRestrictions || r["Food Restrictions"] || "";
                        const allergy = r.allergies || r["Allergies and/or Medical Conditions"] || "";
                        const combined = r.dietInfo || r.briefDietary || [food, allergy].filter(Boolean).join(" / ");
                        return combined
                          ? <PassportPopup passportInfo="" dietInfo={combined} guestName={r.guestName || r.tripName} />
                          : <span style={{ color:"#d1d5db" }}>—</span>;
                      })()}
                    </td>
                    {/* 15. Grocery $ */}
                    <td style={tdStyle}>
                      <input
                        type="text"
                        defaultValue={r.groceryBudget || ""}
                        placeholder="$50–100"
                        onBlur={e => { if (e.target.value !== (r.groceryBudget||"")) saveField(r.id, "groceryBudget", e.target.value); }}
                        style={{ fontSize:11, border:"1px solid #e5e7eb", borderRadius:6, padding:"4px 8px", width:80, background:"#fff", boxSizing:"border-box" }}
                      />
                      {isSaving("groceryBudget") && <span style={{ fontSize:9, color:"#9ca3af" }}>guardando…</span>}
                    </td>
                    {/* 16. Desayuno */}
                    <td style={tdStyle}><OrderCell summary={breakfastSummary} at={breakfastAt} fullText={r.breakfastOrder} icon="☕" /></td>
                    {/* 17. Bebidas */}
                    <td style={tdStyle}><OrderCell summary={drinkSummary} at={r.drinkOrderAt} fullText={r.drinkOrder} icon="🍹" /></td>
                    {/* 18. Compras */}
                    <td style={tdStyle}><OrderCell summary={grocerySummary} at={r.groceryOrderAt} fullText={r.groceryOrder} icon="🛒" /></td>
                    {/* 19. Último pedido */}
                    <td style={tdStyle}>{(() => {
                      const lo = lastClientOrder(r);
                      if (!lo) return <span style={{ color:"#d1d5db" }}>—</span>;
                      return (
                        <div style={{ fontSize:11 }}>
                          <div style={{ fontWeight:600, color:"#374151" }}>{lo.label}</div>
                          <div style={{ fontSize:9, color:"#9ca3af", marginTop:1 }}>
                            {new Date(lo.at).toLocaleDateString("es-CO", { day:"numeric", month:"short", year:"numeric" })}
                            {" · "}
                            {new Date(lo.at).toLocaleTimeString("es-CO", { hour:"2-digit", minute:"2-digit" })}
                          </div>
                        </div>
                      );
                    })()}</td>
                    {/* 20. Grocery Process */}
                    <td style={tdStyle}>
                      <InlineSelect
                        initialValue={r.groceryProcess || ""}
                        options={["", "NEW", "OLD"]}
                        onSave={v => saveField(r.id, "groceryProcess", v)}
                        style={{ width:60 }}
                      />
                    </td>
                    {/* 21. Invoice Process */}
                    <td style={tdStyle}>
                      <InlineSelect
                        initialValue={r.invoiceProcess || ""}
                        options={["", "NEW", "OLD"]}
                        onSave={v => saveField(r.id, "invoiceProcess", v)}
                        style={{ width:60 }}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

    </div>
  );
}

function UnifiedDashboard({ currentUser, onLogout, initialTab, kpiOnly = false }) {
  const sheetUrl =
    "https://docs.google.com/spreadsheets/d/1Tyv5cPTN0MjxezyWRjo-XuIRqOgaPwP-z1heZfgGiuQ/edit#gid=0";

  const isJunior = currentUser?.role === "junior" ||
    Object.values(JUNIOR_CONCIERGES_BY_CITY).flat().includes(currentUser?.name);
  const [tab, setTab] = useState(initialTab || (isJunior ? "clientes" : "clientes"));
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [destinationFilter, setDestinationFilter] = useState("all");
  const [conciergeFilter, setConciergeFilter] = useState("all");
  const [languageFilter, setLanguageFilter] = useState("all");
  const [kickoffs, setKickoffs] = useState([]);
  const [kLoading, setKLoading] = useState(true);
  // KPI filters
  const [kpiPeriod, setKpiPeriod]           = useState("all");
  const [kpiConcierge, setKpiConcierge]     = useState("all");
  const [kpiExportType, setKpiExportType]   = useState("all");
  // KPI 4 – Error Log
  const [errorLog,        setErrorLog]        = useState([]);
  const [errorLogLoading, setErrorLogLoading] = useState(false);
  const [errorLogForm, setErrorLogForm] = useState({ date: new Date().toISOString().slice(0,10), city: "CTG", category: "", severity: "medium", description: "" });
  const [errorLogSaving, setErrorLogSaving] = useState(false);

  // Derive feedback rows from kickoffs (no external sheet fetch needed)
  useEffect(() => {
    const derived = kickoffs
      .filter((k) => k.feedbackAt || k.status === "feedback_submitted")
      .map((k) => {
        const concierge = Array.isArray(k.concierges) ? k.concierges[0] : (k.concierges || "");
        const destination = k.feedbackDestination || k.city || "";
        return {
          guestName: k.guestName || "",
          tripName: k.tripName || "",
          destination,
          concierge,
          language: k.feedbackLanguage || "",
          overallExperience: k.conciergeRating || "",
          service: k.feedbackService || "",
          speed: k.feedbackSpeed || "",
          overallReason: k.feedbackComment || "",
          feedbackAt: k.feedbackAt || "",
        };
      })
      .sort((a, b) => (b.feedbackAt > a.feedbackAt ? 1 : -1));
    setRows(derived);
  }, [kickoffs]);

  useEffect(() => {
    fetchKickoffsFromSheet()
      .then((data) => {
        setKickoffs(Array.isArray(data) ? data : []);
      })
      .catch((err) => {
        console.warn("Kickoffs fetch failed:", err.message);
        setKickoffs([]);
      })
      .finally(() => setKLoading(false));
  }, []);

  // Auto-sync concierge from HubSpot once after initial load: resolve numeric owner IDs to names
  const conciergesSyncedRef = React.useRef(false);
  useEffect(() => {
    if (conciergesSyncedRef.current || !kickoffs.length) return;
    const needsSync = kickoffs.filter(k =>
      k.hubspotDealId && (
        (!k.assignedConcierge && !k.assignedConciergeName) ||
        /^\d+$/.test(String(k.assignedConcierge || ""))
      )
    );
    if (!needsSync.length) return;
    conciergesSyncedRef.current = true;

    (async () => {
      let ownerMap = {};
      try {
        const or = await fetch("/api/hubspot", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "get_owners" }),
        });
        const od = await or.json();
        (od.owners || []).forEach(o => { ownerMap[String(o.id)] = o.name; });
      } catch {}

      for (const k of needsSync) {
        try {
          const r = await fetch("/api/hubspot", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "sync_concierge", data: { dealId: k.hubspotDealId } }),
          });
          const d = await r.json();
          let name = d.concierge || "";
          if (/^\d+$/.test(name)) name = ownerMap[name] || name;
          if (!name && /^\d+$/.test(String(k.assignedConcierge || "")))
            name = ownerMap[String(k.assignedConcierge)] || "";
          if (name && !/^\d+$/.test(name)) {
            await updateKickoffInSheet(k.id, { assignedConcierge: name });
            setKickoffs(prev => prev.map(x => x.id === k.id ? { ...x, assignedConcierge: name } : x));
          }
        } catch {}
      }
    })();
  }, [kickoffs]);

  // Load error log when KPI tab is opened
  useEffect(() => {
    if (tab !== "kpis") return;
    setErrorLogLoading(true);
    fetchErrorLog().then(setErrorLog).catch(() => setErrorLog([])).finally(() => setErrorLogLoading(false));
  }, [tab]);

  // Sync when another tab/component saves a kickoff
  useEffect(() => {
    let bc;
    try {
      bc = new BroadcastChannel("tt_kickoffs");
      bc.onmessage = (e) => {
        if (e.data?.type === "updated" && e.data.id) {
          setKickoffs(prev => prev.map(k => k.id === e.data.id ? { ...k, ...e.data.updates } : k));
        }
      };
    } catch {}
    return () => { try { bc?.close(); } catch {} };
  }, []);

  const uniqueValues = (key) => {
    return [
      "all",
      ...Array.from(
        new Set(rows.map((r) => String(r[key] || "").trim()).filter(Boolean))
      ).sort((a, b) => a.localeCompare(b)),
    ];
  };

  const destinationOptions = uniqueValues("destination");
  const conciergeOptions = uniqueValues("concierge");
  const languageOptions = uniqueValues("language");

  const filteredRows = rows.filter((row) => {
    const okDestination =
      destinationFilter === "all" || row.destination === destinationFilter;
    const okConcierge =
      conciergeFilter === "all" || row.concierge === conciergeFilter;
    const okLanguage =
      languageFilter === "all" || row.language === languageFilter;

    return okDestination && okConcierge && okLanguage;
  });

  const total = filteredRows.length;

  const avg = (key) => {
    const nums = filteredRows
      .map((r) => Number(r[key]))
      .filter((n) => !Number.isNaN(n) && n > 0);

    if (!nums.length) return "—";
    return (nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(1);
  };

  const avgScore = avg("overallExperience");
  const avgService = avg("service");
  const avgSpeed = avg("speed");

  const latest = filteredRows[0] || null;

  const countBy = (key) => {
    const map = {};
    filteredRows.forEach((row) => {
      const value = String(row[key] || "—").trim() || "—";
      map[value] = (map[value] || 0) + 1;
    });

    return Object.entries(map)
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);
  };

  const destinationsData = countBy("destination");
  const conciergeData = countBy("concierge");
  const languageData = countBy("language");

  const scoreDistribution = [1,2,3,4,5,6,7,8,9,10].map((score) => ({
    label: String(score),
    value: filteredRows.filter(
      (r) => Number(r.overallExperience) === score
    ).length,
  }));

  const recentComments = filteredRows.filter(
    (r) =>
      String(r.overallReason || "").trim() ||
      String(r.oneThing || "").trim() ||
      String(r.stayNotes || "").trim()
  );

  // ── Gestión helpers ────────────────────────────────────────────────
  function avgHours(ks, fromKey, toKey) {
    const diffs = ks
      .filter((k) => k[fromKey] && k[toKey])
      .map((k) => (new Date(k[toKey]) - new Date(k[fromKey])) / 3600000);
    if (!diffs.length) return null;
    return diffs.reduce((a, b) => a + b, 0) / diffs.length;
  }
  function fmtHours(h) {
    if (h === null) return "—";
    if (h < 1) return `${Math.round(h * 60)} min`;
    if (h < 24) return `${h.toFixed(1)} hrs`;
    return `${(h / 24).toFixed(1)} días`;
  }

  const STATUS_LABELS = {
    new: { label: "Nuevo", color: "#6b7280" },
    client_submitted: { label: "Enviado por cliente", color: "#2563eb" },
    concierge_editing: { label: "En edición", color: "#d97706" },
    sent_to_preview: { label: "Enviado a preview", color: "#ea580c" },
    sent_to_travify: { label: "Enviado a contabilidad", color: "#7c3aed" },
    feedback_submitted: { label: "Feedback enviado", color: "#059669" },
    done: { label: "Completado", color: "#16a34a" },
  };
  const STATUS_KEYS = ["new", "client_submitted", "concierge_editing", "sent_to_preview", "feedback_submitted", "done"];

  const BarChartCard = ({ title, data }) => {
    const max = Math.max(...data.map((d) => d.value), 1);
    return (
      <div className="tt-card" style={{padding:20}}>
        <p style={{fontSize:12,fontWeight:600,color:"var(--text-2)",marginBottom:14}}>{title}</p>
        <div style={{display:"flex",flexDirection:"column",gap:10}}>
          {data.length ? (
            data.map((item) => (
              <div key={item.label}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:4,gap:8}}>
                  <span style={{fontSize:12,color:"var(--text-1)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{item.label}</span>
                  <span style={{fontSize:12,fontWeight:600,color:"var(--text-1)",flexShrink:0}}>{item.value}</span>
                </div>
                <div style={{height:4,borderRadius:2,background:"var(--border-soft)",overflow:"hidden"}}>
                  <div style={{height:"100%",borderRadius:2,background:"#111",width:`${(item.value/max)*100}%`}}/>
                </div>
              </div>
            ))
          ) : (
            <p style={{fontSize:12,color:"var(--text-3)"}}>Sin datos.</p>
          )}
        </div>
      </div>
    );
  };

  // ── Gestión panel computed values ──────────────────────────────────
  const kTotal = kickoffs.length;
  const kActivos = kickoffs.filter((k) => k.status !== "done").length;
  const kScores = kickoffs
    .filter((k) => k.feedbackAt || k.status === "feedback_submitted")
    .map((k) => Number(k.conciergeRating))
    .filter((n) => !Number.isNaN(n) && n > 0);
  const kAvgScore =
    kScores.length
      ? (kScores.reduce((a, b) => a + b, 0) / kScores.length).toFixed(1)
      : "—";
  const kConversionCount = kickoffs.filter(
    (k) => k.status === "feedback_submitted" || k.status === "done"
  ).length;
  const kConversion =
    kTotal > 0 ? `${Math.round((kConversionCount / kTotal) * 100)}%` : "—";

  const statusCounts = STATUS_KEYS.map((s) => ({
    key: s,
    count: kickoffs.filter((k) => k.status === s).length,
  }));
  const maxStatusCount = Math.max(...statusCounts.map((s) => s.count), 1);

  const timeCreatedToClient = avgHours(kickoffs, "createdAt", "clientSubmittedAt");
  const timeClientToConcierge = avgHours(kickoffs, "clientSubmittedAt", "conciergeEditingAt");
  const timeConciergeToFeedback = avgHours(kickoffs, "conciergeEditingAt", "feedbackAt");

  const conciergeGroups = {};
  kickoffs.forEach((k) => {
    const name = k.assignedConcierge || "Sin asignar";
    conciergeGroups[name] = (conciergeGroups[name] || 0) + 1;
  });
  const topConcierges = Object.entries(conciergeGroups)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
  const maxConciergeCount = Math.max(...topConcierges.map((c) => c.count), 1);


  // ── KPI tab computed values (filtered by kpiPeriod / kpiConcierge) ──────────
  const now = new Date();
  const kpiFiltered = kickoffs.filter(k => {
    if (kpiConcierge !== "all") {
      const names = String(k.assignedConcierge || k.assignedConciergeName || "").split(",").map(s => s.trim());
      if (!names.includes(kpiConcierge)) return false;
    }
    if (kpiPeriod === "all") return true;
    const d = new Date(k.createdAt || k.timestamp || "");
    if (isNaN(d)) return false;
    const diffDays = (now - d) / 86400000;
    if (kpiPeriod === "week")  return diffDays <= 7;
    if (kpiPeriod === "month") return diffDays <= 30;
    return true;
  });
  const kpiN = kpiFiltered.length || 1;
  const kpiRevenues = kpiFiltered.map(k => {
    const cart = Array.isArray(k.cart) ? k.cart : (typeof k.cart === "string" ? (() => { try { return JSON.parse(k.cart); } catch(e) { return []; } })() : []);
    const pax = (() => {
      const n = parseInt(k.groupSize || ((() => { try { return JSON.parse(k.quizAnswers || "{}"); } catch(e) { return {}; } })()).groupSize || 1, 10);
      return isNaN(n) || n < 1 ? 1 : n;
    })();
    return cart.filter(it => it.confirmed !== false).reduce((s, it) => {
      const p = Number(it.priceUsd || it.price_tier_1 || it.price || 0);
      if (isNaN(p)) return s;
      const isPerPerson = String(it.priceUnit || "").toLowerCase().includes("person");
      return s + (isPerPerson ? p * pax : p);
    }, 0);
  });
  const kpiServiceCounts = kpiFiltered.map(k => {
    const cart = Array.isArray(k.cart) ? k.cart : (typeof k.cart === "string" ? (() => { try { return JSON.parse(k.cart); } catch(e) { return []; } })() : []);
    return cart.filter(it => it.confirmed !== false).length;
  });
  const kpiTotalRev  = kpiRevenues.reduce((a, b) => a + b, 0);
  const kpiArpc      = kpiTotalRev / kpiN;
  const kpiAvgSvcs   = kpiServiceCounts.reduce((a, b) => a + b, 0) / kpiN;
  const kpiPct2plus  = (kpiFiltered.filter((_, i) => kpiServiceCounts[i] >= 2).length / kpiN) * 100;
  const getKpiRating = (k) => {
    try {
      const cr = (()=>{ try { return JSON.parse(k.cityRatings||"[]"); } catch { return []; } })().filter(r => Number(r.rating) > 0);
      if (cr.length) return cr.reduce((s, r) => s + Number(r.rating), 0) / cr.length;
    } catch {}
    return Number(k.conciergeRating) || 0;
  };
  const kpiRated     = kpiFiltered.filter(k => getKpiRating(k) > 0);
  const kpiAvgRating = kpiRated.length ? (kpiRated.reduce((s, k) => s + getKpiRating(k), 0) / kpiRated.length).toFixed(1) : "—";
  // Feedback-specific metrics (separate from business KPIs)
  const kpiFeedbackSubmitted = kpiFiltered.filter(k => k.feedbackAt || k.status === "feedback_submitted");
  const kpiFeedbackRate = kpiFiltered.length ? Math.round((kpiFeedbackSubmitted.length / kpiFiltered.length) * 100) : 0;
  // kpiRated for the "Feedback de clientes" block: ONLY client-submitted (1-10 scale)
  const kpiFbRated = kpiFeedbackSubmitted.filter(k => Number(k.conciergeRating) > 0);
  const kpiFbAvg = kpiFbRated.length
    ? (kpiFbRated.reduce((s, k) => s + Number(k.conciergeRating), 0) / kpiFbRated.length).toFixed(1)
    : "—";
  const kpiByConcierge = {};
  const normCityKpi = (v) => {
    const map = { CTG:"cartagena", MDE:"medellín", CDMX:"ciudad de méxico", TUL:"tulum", BOG:"bogotá" };
    const u = String(v||"").trim().toUpperCase();
    return map[u] || u.toLowerCase();
  };
  kpiFiltered.forEach((k, i) => {
    const concierges = String(k.assignedConcierge || k.assignedConciergeName || "Sin asignar")
      .split(",").map(s => s.trim()).filter(Boolean);
    const cities = String(k.city || "").split(",").map(s => normCityKpi(s)).filter(Boolean);
    let cityRatingsArr = [];
    try { cityRatingsArr = JSON.parse(k.cityRatings || "[]").filter(r => Number(r.rating) > 0); } catch {}

    // Credit revenue/svcs to first concierge (trip-level), ratings split by city
    concierges.forEach((name, ci) => {
      if (!kpiByConcierge[name]) kpiByConcierge[name] = { clients: 0, revenue: 0, svcs: 0, ratings: [] };
      if (ci === 0) { // only count client + revenue once (first concierge)
        kpiByConcierge[name].clients++;
        kpiByConcierge[name].revenue += kpiRevenues[i];
        kpiByConcierge[name].svcs    += kpiServiceCounts[i];
      }
    });
    // Assign ratings by city position
    if (cityRatingsArr.length > 0 && concierges.length > 1) {
      cityRatingsArr.forEach(cr => {
        const cityIdx = cities.indexOf(normCityKpi(cr.city));
        const name = concierges[cityIdx >= 0 ? cityIdx : 0];
        kpiByConcierge[name]?.ratings.push(Number(cr.rating));
      });
    } else if (cityRatingsArr.length > 0) {
      cityRatingsArr.forEach(cr => kpiByConcierge[concierges[0]]?.ratings.push(Number(cr.rating)));
    } else if (Number(k.conciergeRating) > 0 && (k.feedbackAt || k.status === "feedback_submitted")) {
      kpiByConcierge[concierges[0]]?.ratings.push(Number(k.conciergeRating));
    }
  });
  // ── Time metrics helpers ─────────────────────────────────────
  const daysBetween = (a, b) => {
    const ta = new Date(a), tb = new Date(b);
    if (isNaN(ta) || isNaN(tb)) return null;
    return Math.round(Math.abs(tb - ta) / 86400000 * 10) / 10;
  };
  const avgDays = (arr) => {
    const valid = arr.filter(v => v !== null);
    return valid.length ? (valid.reduce((a,b) => a+b, 0) / valid.length).toFixed(1) : "—";
  };

  // Time: link created → concierge editing
  const daysToEdit = kpiFiltered.map(k =>
    k.conciergeEditingAt ? daysBetween(k.createdAt, k.conciergeEditingAt) : null
  );
  // Time: link created → sent to Travefy (itinerary ready = contabilidad)
  const daysToSend = kpiFiltered.map(k =>
    k.sentToTravifyAt ? daysBetween(k.createdAt, k.sentToTravifyAt) : null
  );
  // Time: concierge editing → sent to Travefy
  const daysEditToSend = kpiFiltered.map(k =>
    k.conciergeEditingAt && k.sentToTravifyAt ? daysBetween(k.conciergeEditingAt, k.sentToTravifyAt) : null
  );
  const avgDaysToEdit    = avgDays(daysToEdit);
  const avgDaysToSend    = avgDays(daysToSend);
  const avgDaysEditToSend = avgDays(daysEditToSend);
  const sentCount        = kpiFiltered.filter(k => k.sentToTravifyAt).length;

  const kpiConciergeRows = Object.entries(kpiByConcierge)
    .map(([name, d]) => {
      const myKickoffs = kpiFiltered.filter(k => String(k.assignedConcierge || k.assignedConciergeName || "").split(",").map(s=>s.trim()).includes(name));
      const myDays = myKickoffs.map(k => k.sentToTravifyAt ? daysBetween(k.createdAt, k.sentToTravifyAt) : null);
      // Derive city: prefer lookup, fall back to majority city in kickoffs
      const cityFromMap = CONCIERGE_CITIES[name] || "";
      const cityFromKickoffs = (() => {
        const freq = {};
        myKickoffs.forEach(k => { const c = k.city || ""; if (c) freq[c] = (freq[c]||0)+1; });
        const sorted = Object.entries(freq).sort((a,b)=>b[1]-a[1]);
        return sorted[0]?.[0] || "";
      })();
      return {
        name,
        city:      cityFromMap || cityFromKickoffs,
        clients:   d.clients,
        revenue:   d.revenue,
        avgSvcs:   d.clients ? (d.svcs / d.clients).toFixed(1) : "0",
        avgDays:   avgDays(myDays),
        avgRating: d.ratings.length ? (d.ratings.reduce((a,b)=>a+b,0)/d.ratings.length).toFixed(1) : "—",
      };
    })
    .sort((a, b) => b.revenue - a.revenue);

  // ── KPI 3: Google / TripAdvisor reviews ──────────────────────
  const kpiGoogleRatings = kpiFiltered.map(k => Number(k.googleReviewStars) || 0).filter(v => v > 0);
  const kpiTARatings     = kpiFiltered.map(k => Number(k.tripAdvisorReviewStars) || 0).filter(v => v > 0);
  const kpiAvgGoogle     = kpiGoogleRatings.length ? (kpiGoogleRatings.reduce((a,b)=>a+b,0)/kpiGoogleRatings.length).toFixed(1) : "—";
  const kpiAvgTA         = kpiTARatings.length     ? (kpiTARatings.reduce((a,b)=>a+b,0)/kpiTARatings.length).toFixed(1)         : "—";

  // ── KPI 5: Billing timeliness ─────────────────────────────────
  const kpiBillingRows = kpiFiltered
    .filter(k => k.preBillSentAt || k.lynaInvoiceSentAt || k.preBillSent)
    .map(k => {
      const arrival  = k.arrivalDate || k.checkIn || "";
      const sentAt   = k.preBillSentAt || "";
      let daysEarly  = null;
      if (sentAt && arrival) daysEarly = daysBetween(sentAt, arrival);
      return {
        name:         k.guestName || k.tripName || k.id,
        arrival,
        preBillSentAt:  sentAt,
        lynaInvoiceSentAt: k.lynaInvoiceSentAt || "",
        daysEarly,
        onTime:       daysEarly !== null ? daysEarly >= 7 : null,
      };
    })
    .sort((a,b) => (a.arrival||"").localeCompare(b.arrival||""));
  const kpiBillingOnTime   = kpiBillingRows.filter(r => r.onTime === true).length;
  const kpiBillingLate     = kpiBillingRows.filter(r => r.onTime === false).length;
  const kpiBillingPending  = kpiFiltered.filter(k => !k.preBillSentAt && !k.preBillSent).length;

  // ── Pending tasks per concierge ──────────────────────────────
  const pendingByConcierge = {};
  kpiFiltered.forEach(k => {
    const name = k.assignedConcierge || k.assignedConciergeName || "Sin asignar";
    if (!pendingByConcierge[name]) pendingByConcierge[name] = { editing: [], total: 0 };
    pendingByConcierge[name].total++;
    if (k.status === "concierge_editing" || k.status === "client_submitted") {
      pendingByConcierge[name].editing.push(k);
    }
  });
  const pendingRows = Object.entries(pendingByConcierge)
    .map(([name, d]) => {
      const oldest = d.editing.length
        ? Math.max(...d.editing.map(k => daysBetween(k.createdAt, new Date()) || 0))
        : null;
      return { name, pending: d.editing.length, total: d.total, oldestDays: oldest };
    })
    .filter(r => r.pending > 0)
    .sort((a, b) => b.oldestDays - a.oldestDays);

  const kpiStatusMap = {};
  kpiFiltered.forEach(k => { const s = k.status || "new"; kpiStatusMap[s] = (kpiStatusMap[s]||0)+1; });
  const fmtRev = v => v >= 10000 ? "$" + Math.round(v).toLocaleString("es-CO") + " COP" : "$" + v.toLocaleString("en-US",{maximumFractionDigits:0}) + " USD";
  const KpiCard = ({ label, value, sub, color }) => {
    return (
      <div className="tt-card p-5">
        <div style={{fontSize:22,fontWeight:700,color:color?"":undefined,letterSpacing:"-.02em"}} className={color||"text-neutral-900"}>{value}</div>
        <div style={{fontSize:11.5,color:"var(--text-2)",marginTop:4,fontWeight:500}}>{label}</div>
        {sub && <div style={{fontSize:10.5,color:"var(--text-3)",marginTop:2}}>{sub}</div>}
      </div>
    );
  };

  return (
    <div style={{minHeight:"100vh",background:"var(--bg)",color:"var(--text-1)"}}>
      {/* ── Header ── */}
      <header className="tt-topbar">
        <div style={{display:"flex",alignItems:"center",gap:16}}>
          <a href="/menu.html" style={{fontSize:12,color:"var(--text-3)",textDecoration:"none",fontWeight:500}}>← Menú</a>
          <span style={{width:1,height:14,background:"var(--border)",display:"inline-block"}}/>
          <span style={{fontSize:13,fontWeight:600,color:"var(--text-1)"}}>Dashboard</span>
        </div>
        <div style={{display:"flex",alignItems:"center",gap:8}}>
          <a href={sheetUrl} target="_blank" rel="noreferrer" className="tt-btn-ghost" style={{textDecoration:"none",whiteSpace:"nowrap"}}>Ver Sheet ↗</a>
          {isSuperAdmin(currentUser) && (
            <a href="/?mode=users" className="tt-btn-ghost" style={{textDecoration:"none"}}>👥 Usuarios</a>
          )}
          <a href="/menu.html" className="tt-btn-ghost" style={{textDecoration:"none"}}>Menu</a>
          {currentUser && (
            <div style={{display:"flex",alignItems:"center",gap:8,paddingLeft:8,borderLeft:"1px solid var(--border)"}}>
              <span style={{fontSize:11,color:"var(--text-3)"}}>{currentUser.name}</span>
              <span style={{fontSize:10,padding:"2px 7px",borderRadius:99,background:ROLE_META[currentUser.role]?.bg||"#e5e7eb",color:ROLE_META[currentUser.role]?.color||"#111",fontWeight:600}}>{ROLE_META[currentUser.role]?.label||currentUser.role}</span>
              <a href="/?mode=pin" style={{fontSize:11,color:"var(--text-3)",textDecoration:"none"}}>🔑 PIN</a>
              <button onClick={onLogout} style={{fontSize:11,color:"var(--text-3)",background:"none",border:"none",cursor:"pointer"}}>Salir</button>
            </div>
          )}
        </div>
      </header>

      <div style={{width:"100%",padding:"0 16px 24px"}}>
        {/* ── Tabs ── */}
        {!kpiOnly && (
          <div style={{display:"flex",gap:6,marginBottom:24,borderBottom:"1px solid var(--border)",paddingBottom:0}}>
            {[
              { id: "clientes", label: "Clientes" },
              ...( !isJunior ? [{ id: "feedback", label: "Feedback" }] : [] ),
              ...( ["admin","concierge","junior","marketing"].includes(currentUser?.role) ? [{ id: "menus", label: "🍹 Menús" }] : [] ),
              ...( isSuperAdmin(currentUser) ? [{ id: "kpis", label: "📊 KPIs" }] : [] ),
              ...( isSuperAdmin(currentUser) || currentUser?.role === "marketing" ? [{ id: "updates", label: "🛠 Updates" }] : [] ),
            ].map(({ id, label }) => (
              <button key={id} onClick={() => setTab(id)}
                style={{
                  padding:"8px 16px",
                  fontSize:12.5,
                  fontWeight:500,
                  background:"none",
                  border:"none",
                  borderBottom: tab===id ? "2px solid #111" : "2px solid transparent",
                  color: tab===id ? "var(--text-1)" : "var(--text-3)",
                  cursor:"pointer",
                  marginBottom:-1,
                  transition:"color .12s, border-color .12s",
                }}>
                {label}
              </button>
            ))}
          </div>
        )}

        {/* ══ Operaciones banner (juniors only) ══ */}
        {isJunior && (
          <div style={{display:"flex",gap:12,marginBottom:16,padding:"14px 16px",background:"#f0fdf4",border:"1px solid #bbf7d0",borderRadius:12}}>
            <span style={{fontSize:13,color:"#166534",fontWeight:600,flexShrink:0}}>Tus accesos:</span>
            <a href="/?mode=f-checkin" style={{fontSize:13,color:"#166534",textDecoration:"none",fontWeight:500,padding:"4px 12px",background:"#dcfce7",borderRadius:8,border:"1px solid #86efac"}}>🤝 Check-In & Concierge</a>
            <a href="/?mode=f-transporte" style={{fontSize:13,color:"#166534",textDecoration:"none",fontWeight:500,padding:"4px 12px",background:"#dcfce7",borderRadius:8,border:"1px solid #86efac"}}>🚗 Transporte</a>
          </div>
        )}

        {/* ══ Clientes tab ══ */}
        {!kpiOnly && tab === "clientes" && (
          <ClientesTable kickoffs={kickoffs} loading={kLoading} />
        )}

        {/* ══ Menús tab ══ */}
        {!kpiOnly && tab === "menus" && (
          <Suspense fallback={<PageLoader />}>
            <MenuAdminPanel />
          </Suspense>
        )}

        {/* ══ KPIs tab ══ */}
        {(kpiOnly || tab === "kpis") && (
          <>
            {kLoading ? (
              <div className="tt-card" style={{padding:24,fontSize:13,color:"var(--text-3)"}}>Cargando KPIs…</div>
            ) : (
              <>
                {/* Filters */}
                <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:20,alignItems:"center"}}>
                  {["all","month","week"].map(p => (
                    <button key={p} onClick={() => setKpiPeriod(p)}
                      className={"tt-pill" + (kpiPeriod===p?" active":"")}>
                      {p==="all"?"Todo tiempo":p==="month"?"Último mes":"Última semana"}
                    </button>
                  ))}
                  <select value={kpiConcierge} onChange={e=>setKpiConcierge(e.target.value)}
                    style={{fontSize:11.5,border:"1px solid var(--border)",borderRadius:"var(--radius-sm)",padding:"4px 8px",background:"var(--surface)",color:"var(--text-2)"}}>
                    <option value="all">Todos los concierges</option>
                    {CONCIERGE_NAMES.map(c=><option key={c} value={c}>{c}</option>)}
                  </select>
                  {/* KPI type selector + export */}
                  <div style={{marginLeft:"auto",display:"flex",alignItems:"center",gap:6}}>
                    <select
                      value={kpiExportType}
                      onChange={e => setKpiExportType(e.target.value)}
                      style={{fontSize:11.5,border:"1px solid var(--border)",borderRadius:"var(--radius-sm)",padding:"4px 8px",background:"var(--surface)",color:"var(--text-2)"}}
                      title="Qué KPI exportar"
                    >
                      {Object.entries(KPI_EXPORT_TYPES).map(([k, v]) => (
                        <option key={k} value={k}>{v.label}</option>
                      ))}
                    </select>
                    <button
                      onClick={() => exportKpiCsv(kickoffs, kpiPeriod, kpiConcierge, kpiExportType)}
                      className="tt-btn-ghost"
                      title="Descargar datos como CSV"
                    >
                      Exportar CSV
                    </button>
                  </div>
                </div>

                {/* ── KPI 1 · Revenue & Services ── */}
                <div className="flex items-center gap-2 mb-3">
                  <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-widest bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-0.5">KPI 1</span>
                  <span className="text-sm font-semibold text-neutral-800">Revenue & Services</span>
                </div>
                {/* Main KPI cards */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
                  <KpiCard label="Clientes en período" value={kpiFiltered.length} />
                  <KpiCard label="Revenue total" value={fmtRev(kpiTotalRev)} color="text-emerald-700"/>
                  <KpiCard label="ARPC" value={fmtRev(kpiArpc)} sub="avg revenue/cliente"/>
                  <KpiCard label="Servicios promedio" value={kpiAvgSvcs.toFixed(1)} sub="por cliente"/>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-6">
                  <KpiCard label="Clientes con 2+ servicios" value={kpiPct2plus.toFixed(0) + "%"} sub={kpiFiltered.filter((_,i)=>kpiServiceCounts[i]>=2).length + " de " + kpiFiltered.length}/>
                  <KpiCard label="Sin servicios" value={kpiFiltered.filter((_,i)=>kpiServiceCounts[i]===0).length} sub="sin items confirmados"/>
                  <KpiCard label="Total servicios" value={kpiServiceCounts.reduce((a,b)=>a+b,0)} sub="en todos los kickoffs filtrados"/>
                </div>

                {/* ── KPI 2 · Planning Efficiency ── */}
                <div className="flex items-center gap-2 mb-3 mt-2">
                  <span className="text-[10px] font-bold text-blue-700 uppercase tracking-widest bg-blue-50 border border-blue-200 rounded-full px-2.5 py-0.5">KPI 2</span>
                  <span className="text-sm font-semibold text-neutral-800">Planning Efficiency · Meta: itinerario en ≤7 días</span>
                </div>
                <div className="tt-card" style={{padding:20,marginBottom:12}}>
                  <div style={{display:"flex",alignItems:"baseline",gap:8,marginBottom:12}}>
                    <span className="tt-section-title">Tiempos promedio del proceso</span>
                    <span style={{fontSize:11,color:"var(--text-3)"}}>desde creación del link hasta cada etapa</span>
                    {avgDaysToSend !== "—" && (
                      <span style={{
                        marginLeft:"auto", fontSize:11, fontWeight:600, padding:"2px 10px", borderRadius:99,
                        background: Number(avgDaysToSend) <= 7 ? "#f0fdf4" : "#fff7ed",
                        color: Number(avgDaysToSend) <= 7 ? "#15803d" : "#c2410c",
                        border: "1px solid " + (Number(avgDaysToSend) <= 7 ? "#bbf7d0" : "#fed7aa"),
                      }}>
                        {Number(avgDaysToSend) <= 7 ? "✓ En meta" : "↑ Por encima de meta"}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {[
                      {val:avgDaysToEdit, label:"Link → Concierge empieza", sub:`${daysToEdit.filter(v=>v!==null).length} trips`},
                      {val:avgDaysEditToSend, label:"Edición → Itinerario listo", sub:`${daysEditToSend.filter(v=>v!==null).length} trips`, color:"#2563eb"},
                      {val:avgDaysToSend, label:"Link → Contabilidad", sub:"total end-to-end", color:"#16a34a"},
                      {val:sentCount, label:"Enviados a contabilidad", sub:`de ${kpiFiltered.length} en período`, color:"#d97706"},
                    ].map((m,i)=>(
                      <div key={i} style={{background:"var(--bg)",border:"1px solid var(--border-soft)",borderRadius:"var(--radius)",padding:"14px 16px"}}>
                        <div style={{fontSize:20,fontWeight:700,color:m.color||"var(--text-1)",letterSpacing:"-.02em"}}>{m.val}<span style={{fontSize:12,fontWeight:400,color:"var(--text-3)",marginLeft:3}}>días</span></div>
                        <div style={{fontSize:11.5,color:"var(--text-2)",marginTop:3}}>{m.label}</div>
                        <div style={{fontSize:10.5,color:"var(--text-3)",marginTop:1}}>{m.sub}</div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* ── Pending tasks ── */}
                {pendingRows.length > 0 && (
                  <div className="tt-card" style={{overflow:"hidden",marginBottom:12}}>
                    <div style={{padding:"12px 20px",borderBottom:"1px solid var(--border)",display:"flex",alignItems:"center",justifyContent:"space-between"}}>
                      <span className="tt-section-title">Pendientes por concierge</span>
                      <span style={{fontSize:11,color:"var(--text-3)"}}>En edición o listos para procesar</span>
                    </div>
                    <div style={{overflowX:"auto"}}>
                      <table className="tt-table min-w-full">
                        <thead>
                          <tr>
                            <th style={{textAlign:"left"}}>Concierge</th>
                            <th style={{textAlign:"center"}}>Pendientes</th>
                            <th style={{textAlign:"center"}}>Más antiguo</th>
                            <th style={{textAlign:"left"}}>Estado</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pendingRows.map(row => (
                            <tr key={row.name}>
                              <td style={{fontWeight:500}}>{row.name}</td>
                              <td style={{textAlign:"center"}}>
                                <span style={{
                                  display:"inline-flex",alignItems:"center",justifyContent:"center",
                                  width:24,height:24,borderRadius:4,fontSize:11,fontWeight:700,
                                  background: row.pending>=3?"#FEF2F2":row.pending===2?"#FFFBEB":"#EFF6FF",
                                  color: row.pending>=3?"#DC2626":row.pending===2?"#D97706":"#2563EB",
                                }}>
                                  {row.pending}
                                </span>
                              </td>
                              <td style={{textAlign:"center"}}>
                                {row.oldestDays !== null ? (
                                  <span style={{fontSize:12,fontWeight:600,color:row.oldestDays>5?"#DC2626":row.oldestDays>2?"#D97706":"var(--text-3)"}}>
                                    {row.oldestDays}d
                                  </span>
                                ) : "—"}
                              </td>
                              <td>
                                <span className="tt-badge" style={
                                  row.oldestDays>5 ? {background:"#FEF2F2",color:"#DC2626"} :
                                  row.oldestDays>2 ? {background:"#FFFBEB",color:"#D97706"} :
                                                    {background:"#F0FDF4",color:"#16A34A"}
                                }>
                                  {row.oldestDays>5?"Needs attention":row.oldestDays>2?"Review soon":"On track"}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Status breakdown */}
                <div className="tt-card" style={{padding:20,marginBottom:12}}>
                  <span className="tt-section-title" style={{display:"block",marginBottom:12}}>Estado de clientes</span>
                  <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
                    {Object.entries(kpiStatusMap).map(([s,cnt]) => (
                      <div key={s} style={{display:"flex",alignItems:"center",gap:8,background:"var(--bg)",border:"1px solid var(--border)",borderRadius:"var(--radius-sm)",padding:"5px 12px"}}>
                        <span style={{fontSize:11.5,color:"var(--text-2)"}}>{STATUS_LABELS[s]?.label || s}</span>
                        <span style={{fontSize:13,fontWeight:700,color:"var(--text-1)"}}>{cnt}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* ── Feedback section ── */}
                <div className="bg-white rounded-2xl border border-violet-200 overflow-hidden mb-4">
                  <div className="px-5 py-3 border-b border-violet-100 bg-violet-50 flex items-center gap-2">
                    <span className="text-sm font-semibold text-violet-800">💬 Feedback de clientes</span>
                    <span className="ml-auto text-[11px] text-violet-500">Formularios enviados por clientes</span>
                  </div>
                  <div className="p-5">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-4">
                      <div className="bg-violet-50 rounded-xl border border-violet-100 p-4">
                        <div className="text-2xl font-bold text-violet-700">{kpiFeedbackSubmitted.length}</div>
                        <div className="text-xs text-stone-500 mt-1">Formularios recibidos</div>
                        <div className="text-[10px] text-stone-400 mt-0.5">{kpiFeedbackRate}% de clientes del período</div>
                      </div>
                      <div className="bg-amber-50 rounded-xl border border-amber-100 p-4">
                        <div className="text-2xl font-bold text-amber-600">{kpiFbAvg} <span className="text-sm font-normal text-stone-400">/ 10 ⭐</span></div>
                        <div className="text-xs text-stone-500 mt-1">Rating promedio</div>
                        <div className="text-[10px] text-stone-400 mt-0.5">{kpiFbRated.length} formularios con score</div>
                      </div>
                      <div className="bg-teal-50 rounded-xl border border-teal-100 p-4">
                        <div className="text-2xl font-bold text-teal-700">{kpiFbRated.filter(k=>Number(k.conciergeRating)>=8).length}</div>
                        <div className="text-xs text-stone-500 mt-1">Scores altos (8–10 ⭐)</div>
                        <div className="text-[10px] text-stone-400 mt-0.5">
                          {kpiFbRated.length ? Math.round(kpiFbRated.filter(k=>Number(k.conciergeRating)>=8).length / kpiFbRated.length * 100) : 0}% satisfacción alta
                        </div>
                      </div>
                    </div>
                    {/* Per-concierge rating breakdown */}
                    {kpiConciergeRows.some(r => r.avgRating !== "—") && (
                      <div>
                        <p className="text-[11px] font-semibold text-stone-400 uppercase tracking-wide mb-2">Rating por concierge</p>
                        <div className="space-y-2">
                          {kpiConciergeRows.filter(r => r.avgRating !== "—").map(row => {
                            const n = Number(row.avgRating);
                            const pct = (n / 10) * 100;
                            const color = n >= 8 ? "bg-teal-400" : n >= 6 ? "bg-amber-400" : "bg-red-400";
                            return (
                              <div key={row.name} className="flex items-center gap-3">
                                <span className="text-xs text-stone-600 w-36 truncate">{row.name}</span>
                                <div className="flex-1 h-2 rounded-full bg-stone-100 overflow-hidden">
                                  <div className={"h-full rounded-full " + color} style={{ width: pct + "%" }} />
                                </div>
                                <span className="text-xs font-semibold text-stone-700 w-10 text-right">{row.avgRating}/10</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Per-concierge table */}
                {kpiConciergeRows.length > 0 && (
                  <div className="bg-white rounded-2xl border border-stone-200 overflow-hidden">
                    <div className="px-5 py-3 border-b border-stone-100 flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-stone-700">Breakdown por concierge</h2>
                      <button
                        onClick={() => exportKpiCsv(kickoffs, kpiPeriod, kpiConcierge)}
                        className="px-3 py-1 text-xs rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-medium"
                      >
                        📥 Exportar
                      </button>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="min-w-full text-sm">
                        <thead className="bg-stone-50 text-[11px] text-stone-400 uppercase tracking-wide">
                          <tr>
                            <th className="px-5 py-2 text-left font-medium">Concierge</th>
                            <th className="px-5 py-2 text-left font-medium">Ciudad</th>
                            <th className="px-5 py-2 text-center font-medium">Clientes</th>
                            <th className="px-5 py-2 text-right font-medium">Revenue</th>
                            <th className="px-5 py-2 text-center font-medium">Svcs/cliente</th>
                            <th className="px-5 py-2 text-center font-medium">Días promedio</th>
                            <th className="px-5 py-2 text-center font-medium"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-50">
                          {kpiConciergeRows.map(row => (
                            <tr key={row.name} className="hover:bg-stone-50">
                              <td className="px-5 py-3 font-medium text-stone-800">{row.name}</td>
                              <td className="px-5 py-3">
                                {row.city ? (
                                  <span className="px-2 py-0.5 rounded-full bg-stone-100 text-stone-600 text-[11px] font-semibold">{row.city}</span>
                                ) : <span className="text-stone-400">—</span>}
                              </td>
                              <td className="px-5 py-3 text-center text-stone-600">{row.clients}</td>
                              <td className="px-5 py-3 text-right font-semibold text-emerald-700">{fmtRev(row.revenue)}</td>
                              <td className="px-5 py-3 text-center text-stone-600">{row.avgSvcs}</td>
                              <td className="px-5 py-3 text-center text-blue-600 font-medium">{row.avgDays === "—" ? "—" : row.avgDays + "d"}</td>
                              <td className="px-3 py-3 text-center">
                                <button
                                  onClick={() => exportKpiCsv(kickoffs, kpiPeriod, row.name, kpiExportType)}
                                  title={`Exportar solo ${row.name.split(" ")[0]}`}
                                  className="px-2 py-1 text-[11px] rounded-lg border border-stone-200 bg-white text-stone-500 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-700 transition"
                                >
                                  📥
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* ── KPI 3 · Guest Satisfaction (Google / TripAdvisor) ── */}
                <div className="flex items-center gap-2 mb-3 mt-4">
                  <span className="text-[10px] font-bold text-amber-700 uppercase tracking-widest bg-amber-50 border border-amber-200 rounded-full px-2.5 py-0.5">KPI 3</span>
                  <span className="text-sm font-semibold text-neutral-800">Guest Satisfaction · Reseñas Google & TripAdvisor</span>
                </div>
                <div className="bg-white rounded-2xl border border-amber-200 overflow-hidden mb-4">
                  <div className="px-5 py-3 border-b border-amber-100 bg-amber-50 flex items-center gap-2">
                    <span className="text-sm font-semibold text-amber-800">⭐ Reseñas externas</span>
                    <span className="ml-auto text-[11px] text-amber-500">Se registran en el panel de cada cliente</span>
                  </div>
                  <div className="p-5">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="bg-amber-50 rounded-xl border border-amber-100 p-4">
                        <div className="text-2xl font-bold text-amber-700">{kpiAvgGoogle} <span className="text-sm font-normal text-stone-400">/ 5</span></div>
                        <div className="text-xs text-stone-500 mt-1">Google · promedio</div>
                        <div className="text-[10px] text-stone-400 mt-0.5">{kpiGoogleRatings.length} reseñas registradas</div>
                      </div>
                      <div className="bg-emerald-50 rounded-xl border border-emerald-100 p-4">
                        <div className="text-2xl font-bold text-emerald-700">{kpiAvgTA} <span className="text-sm font-normal text-stone-400">/ 5</span></div>
                        <div className="text-xs text-stone-500 mt-1">TripAdvisor · promedio</div>
                        <div className="text-[10px] text-stone-400 mt-0.5">{kpiTARatings.length} reseñas registradas</div>
                      </div>
                      <div className="bg-stone-50 rounded-xl border border-stone-100 p-4">
                        <div className="text-2xl font-bold text-stone-700">{kpiFiltered.filter(k=>Number(k.googleReviewStars)>=4||Number(k.tripAdvisorReviewStars)>=4).length}</div>
                        <div className="text-xs text-stone-500 mt-1">Reseñas 4–5 ⭐</div>
                        <div className="text-[10px] text-stone-400 mt-0.5">alta satisfacción</div>
                      </div>
                      <div className="bg-stone-50 rounded-xl border border-stone-100 p-4">
                        <div className="text-2xl font-bold text-stone-400">{kpiFiltered.filter(k=>!k.googleReviewStars && !k.tripAdvisorReviewStars).length}</div>
                        <div className="text-xs text-stone-500 mt-1">Sin reseña registrada</div>
                        <div className="text-[10px] text-stone-400 mt-0.5">de {kpiFiltered.length} clientes</div>
                      </div>
                    </div>
                    {kpiGoogleRatings.length === 0 && kpiTARatings.length === 0 && (
                      <p className="text-sm text-stone-400 mt-4 italic">Registra las reseñas de Google y TripAdvisor en el panel de cada cliente (sección 📊 KPIs) para ver los promedios acá.</p>
                    )}
                  </div>
                </div>

                {/* ── KPI 4 · Execution Quality · Error Log ── */}
                <div className="flex items-center gap-2 mb-3 mt-4">
                  <span className="text-[10px] font-bold text-red-700 uppercase tracking-widest bg-red-50 border border-red-200 rounded-full px-2.5 py-0.5">KPI 4</span>
                  <span className="text-sm font-semibold text-neutral-800">Execution Quality · Error Log</span>
                </div>
                <div className="bg-white rounded-2xl border border-red-100 overflow-hidden mb-4">
                  <div className="px-5 py-3 border-b border-red-50 bg-red-50 flex items-center gap-2">
                    <span className="text-sm font-semibold text-red-800">🛠️ Registro de errores</span>
                    <span className="ml-auto text-[11px] text-red-400">Diligenciar después de cada reunión semanal</span>
                  </div>
                  <div className="p-5 space-y-4">
                    {/* New error form */}
                    <div className="bg-stone-50 rounded-xl border border-stone-200 p-4 space-y-3">
                      <p className="text-[11px] font-semibold text-stone-500 uppercase tracking-wider">+ Nuevo error</p>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div>
                          <label className="text-[11px] text-stone-500 block mb-1">Fecha</label>
                          <input type="date" value={errorLogForm.date}
                            onChange={e => setErrorLogForm(f => ({...f, date: e.target.value}))}
                            className="w-full border border-stone-200 rounded-lg px-2 py-1.5 text-sm" />
                        </div>
                        <div>
                          <label className="text-[11px] text-stone-500 block mb-1">Ciudad</label>
                          <select value={errorLogForm.city}
                            onChange={e => setErrorLogForm(f => ({...f, city: e.target.value}))}
                            className="w-full border border-stone-200 rounded-lg px-2 py-1.5 text-sm bg-white">
                            <option value="CTG">Cartagena</option>
                            <option value="MDE">Medellín</option>
                            <option value="CDMX">Ciudad de México</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[11px] text-stone-500 block mb-1">Categoría</label>
                          <select value={errorLogForm.category}
                            onChange={e => setErrorLogForm(f => ({...f, category: e.target.value}))}
                            className="w-full border border-stone-200 rounded-lg px-2 py-1.5 text-sm bg-white">
                            <option value="">— Categoría —</option>
                            <option value="transporte">Transporte</option>
                            <option value="comunicacion">Comunicación</option>
                            <option value="proveedor">Proveedor</option>
                            <option value="itinerario">Itinerario</option>
                            <option value="facturacion">Facturación</option>
                            <option value="otro">Otro</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[11px] text-stone-500 block mb-1">Severidad</label>
                          <select value={errorLogForm.severity}
                            onChange={e => setErrorLogForm(f => ({...f, severity: e.target.value}))}
                            className="w-full border border-stone-200 rounded-lg px-2 py-1.5 text-sm bg-white">
                            <option value="low">Baja</option>
                            <option value="medium">Media</option>
                            <option value="high">Alta</option>
                          </select>
                        </div>
                      </div>
                      <div>
                        <label className="text-[11px] text-stone-500 block mb-1">Descripción del error</label>
                        <textarea value={errorLogForm.description} rows={2}
                          onChange={e => setErrorLogForm(f => ({...f, description: e.target.value}))}
                          placeholder="¿Qué pasó? ¿Cómo se resolvió?"
                          className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm resize-none" />
                      </div>
                      <button
                        disabled={!errorLogForm.description.trim() || !errorLogForm.category || errorLogSaving}
                        onClick={async () => {
                          if (!errorLogForm.description.trim() || !errorLogForm.category) return;
                          setErrorLogSaving(true);
                          try {
                            const updated = await appendErrorLogEntry({ ...errorLogForm, author: currentUser?.name || "" });
                            setErrorLog(updated);
                            setErrorLogForm(f => ({ ...f, description: "", category: "" }));
                          } catch(e) { alert("Error al guardar: " + e.message); }
                          setErrorLogSaving(false);
                        }}
                        className="px-4 py-2 rounded-lg bg-red-700 text-white text-sm font-medium hover:bg-red-800 disabled:opacity-40 disabled:cursor-not-allowed transition"
                      >
                        {errorLogSaving ? "Guardando…" : "Registrar error"}
                      </button>
                    </div>
                    {/* Error log table */}
                    {errorLogLoading ? (
                      <p className="text-sm text-stone-400">Cargando log…</p>
                    ) : errorLog.length === 0 ? (
                      <p className="text-sm text-stone-400 italic">No hay errores registrados en este período.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="min-w-full text-sm">
                          <thead className="bg-stone-50 text-[11px] text-stone-400 uppercase tracking-wide">
                            <tr>
                              <th className="px-4 py-2 text-left">Fecha</th>
                              <th className="px-4 py-2 text-left">Ciudad</th>
                              <th className="px-4 py-2 text-left">Categoría</th>
                              <th className="px-4 py-2 text-left">Sev.</th>
                              <th className="px-4 py-2 text-left">Descripción</th>
                              <th className="px-4 py-2 text-left">Autor</th>
                              <th className="px-4 py-2"></th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-stone-50">
                            {[...errorLog].reverse().map(entry => (
                              <tr key={entry._id} className="hover:bg-stone-50">
                                <td className="px-4 py-2 text-stone-600 whitespace-nowrap">{entry.date}</td>
                                <td className="px-4 py-2">
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-stone-100 text-stone-600">{entry.city}</span>
                                </td>
                                <td className="px-4 py-2 text-stone-600 capitalize">{entry.category}</td>
                                <td className="px-4 py-2">
                                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${entry.severity==="high"?"bg-red-100 text-red-700":entry.severity==="medium"?"bg-amber-100 text-amber-700":"bg-stone-100 text-stone-500"}`}>
                                    {entry.severity==="high"?"Alta":entry.severity==="medium"?"Media":"Baja"}
                                  </span>
                                </td>
                                <td className="px-4 py-2 text-stone-700 max-w-xs truncate">{entry.description}</td>
                                <td className="px-4 py-2 text-stone-400 text-xs">{entry.author}</td>
                                <td className="px-4 py-2">
                                  <button onClick={async () => {
                                    const updated = await deleteErrorLogEntry(entry._id);
                                    setErrorLog(updated);
                                  }} className="text-stone-300 hover:text-red-500 text-xs px-1">✕</button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>

                {/* ── KPI 5 · Billing Timeliness ── */}
                <div className="flex items-center gap-2 mb-3 mt-4">
                  <span className="text-[10px] font-bold text-violet-700 uppercase tracking-widest bg-violet-50 border border-violet-200 rounded-full px-2.5 py-0.5">KPI 5</span>
                  <span className="text-sm font-semibold text-neutral-800">Billing Timeliness · Pre-Bill a Lyna · Meta: 7+ días antes del arrival</span>
                </div>
                <div className="bg-white rounded-2xl border border-violet-100 overflow-hidden mb-6">
                  <div className="px-5 py-3 border-b border-violet-50 bg-violet-50 flex items-center gap-2">
                    <span className="text-sm font-semibold text-violet-800">🧾 Facturación oportuna</span>
                    <span className="ml-auto text-[11px] text-violet-400">Se registra en el panel de cada cliente (📊 KPIs)</span>
                  </div>
                  <div className="p-5">
                    <div className="grid grid-cols-3 gap-3 mb-4">
                      <div className="bg-emerald-50 rounded-xl border border-emerald-100 p-4">
                        <div className="text-2xl font-bold text-emerald-700">{kpiBillingOnTime}</div>
                        <div className="text-xs text-stone-500 mt-1">A tiempo (7+ días)</div>
                      </div>
                      <div className="bg-red-50 rounded-xl border border-red-100 p-4">
                        <div className="text-2xl font-bold text-red-700">{kpiBillingLate}</div>
                        <div className="text-xs text-stone-500 mt-1">Tarde (&lt;7 días)</div>
                      </div>
                      <div className="bg-stone-50 rounded-xl border border-stone-100 p-4">
                        <div className="text-2xl font-bold text-stone-400">{kpiBillingPending}</div>
                        <div className="text-xs text-stone-500 mt-1">Sin Pre-Bill registrado</div>
                      </div>
                    </div>
                    {kpiBillingRows.length > 0 && (
                      <div className="overflow-x-auto">
                        <table className="min-w-full text-sm">
                          <thead className="bg-stone-50 text-[11px] text-stone-400 uppercase tracking-wide">
                            <tr>
                              <th className="px-4 py-2 text-left">Cliente</th>
                              <th className="px-4 py-2 text-left">Arrival</th>
                              <th className="px-4 py-2 text-left">Pre-Bill enviado</th>
                              <th className="px-4 py-2 text-left">Factura Lyna</th>
                              <th className="px-4 py-2 text-center">Días de anticipación</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-stone-50">
                            {kpiBillingRows.map((row, i) => (
                              <tr key={i} className="hover:bg-stone-50">
                                <td className="px-4 py-2 font-medium text-stone-800 max-w-[140px] truncate">{row.name}</td>
                                <td className="px-4 py-2 text-stone-600 whitespace-nowrap">{row.arrival || "—"}</td>
                                <td className="px-4 py-2 text-stone-600 whitespace-nowrap">{row.preBillSentAt || "—"}</td>
                                <td className="px-4 py-2 text-stone-600 whitespace-nowrap">{row.lynaInvoiceSentAt || "—"}</td>
                                <td className="px-4 py-2 text-center">
                                  {row.daysEarly !== null ? (
                                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${row.onTime ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}`}>
                                      {row.daysEarly}d {row.onTime ? "✓" : "⚠"}
                                    </span>
                                  ) : "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {kpiBillingRows.length === 0 && (
                      <p className="text-sm text-stone-400 italic">Registra las fechas de Pre-Bill en el panel de cada cliente (📊 KPIs) para ver el seguimiento acá.</p>
                    )}
                  </div>
                </div>

              </>
            )}
          </>
        )}

        {/* ══ Gestión tab ══ */}
        {tab === "gestion" && (
          <>
            {kLoading ? (
              <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm text-sm text-stone-500">
                Cargando datos de gestión...
              </div>
            ) : (
              <>
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                  <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
                    <p className="text-sm text-stone-500">Total kickoffs</p>
                    <p className="mt-2 text-3xl font-semibold">{kTotal}</p>
                  </div>
                  <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
                    <p className="text-sm text-stone-500">Activos</p>
                    <p className="mt-2 text-3xl font-semibold">{kActivos}</p>
                  </div>
                  <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
                    <p className="text-sm text-stone-500">Score promedio</p>
                    <p className="mt-2 text-3xl font-semibold">{kAvgScore}</p>
                  </div>
                  <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
                    <p className="text-sm text-stone-500">Conversión</p>
                    <p className="mt-2 text-3xl font-semibold">{kConversion}</p>
                  </div>
                </div>

                <div className="mt-6 grid gap-6 lg:grid-cols-2">
                  <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
                    <p className="text-lg font-semibold mb-4">Distribución por estado</p>
                    <div className="space-y-3">
                      {statusCounts.map(({ key, count }) => {
                        const { label, color } = STATUS_LABELS[key];
                        const pct = kTotal > 0 ? Math.round((count / kTotal) * 100) : 0;
                        return (
                          <div key={key}>
                            <div className="mb-1 flex items-center justify-between gap-3 text-sm">
                              <span className="truncate" style={{ color }}>{label}</span>
                              <span className="font-semibold text-stone-700">
                                {count} <span className="text-stone-400 font-normal">({pct}%)</span>
                              </span>
                            </div>
                            <div className="h-3 rounded-full bg-stone-100 overflow-hidden">
                              <div className="h-full rounded-full"
                                style={{ width: (count / maxStatusCount) * 100 + "%", backgroundColor: color }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
                    <p className="text-lg font-semibold mb-4">Tiempo promedio por etapa</p>
                    <div className="space-y-4 text-sm">
                      <div className="flex items-center justify-between rounded-xl border border-stone-100 px-4 py-3">
                        <span className="text-stone-600">Creado → Cliente envía</span>
                        <span className="font-semibold">{fmtHours(timeCreatedToClient)}</span>
                      </div>
                      <div className="flex items-center justify-between rounded-xl border border-stone-100 px-4 py-3">
                        <span className="text-stone-600">Cliente → Edición concierge</span>
                        <span className="font-semibold">{fmtHours(timeClientToConcierge)}</span>
                      </div>
                      <div className="flex items-center justify-between rounded-xl border border-stone-100 px-4 py-3">
                        <span className="text-stone-600">Edición → Feedback</span>
                        <span className="font-semibold">{fmtHours(timeConciergeToFeedback)}</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-6 rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
                  <p className="text-lg font-semibold mb-4">Top concierges</p>
                  {topConcierges.length ? (
                    <div className="space-y-3">
                      {topConcierges.map(({ name, count }) => (
                        <div key={name}>
                          <div className="mb-1 flex items-center justify-between gap-3 text-sm">
                            <span className="truncate text-stone-700">{name}</span>
                            <span className="font-semibold">{count}</span>
                          </div>
                          <div className="h-3 rounded-full bg-stone-100 overflow-hidden">
                            <div className="h-full rounded-full bg-stone-800"
                              style={{ width: (count / maxConciergeCount) * 100 + "%" }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-stone-500">Sin datos de concierges todavía.</p>
                  )}
                </div>
              </>
            )}
          </>
        )}

        {/* ══ Updates tab ══ */}
        {!kpiOnly && tab === "updates" && <WeeklyUpdates />}

        {/* ══ Feedback tab ══ */}
        {!kpiOnly && tab === "feedback" && (
          <>
            <div className="mb-6 grid gap-4 md:grid-cols-3">
              <select value={destinationFilter} onChange={(e) => setDestinationFilter(e.target.value)}
                className="rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm">
                {destinationOptions.map((opt) => (
                  <option key={opt} value={opt}>{opt === "all" ? "Todos los destinos" : opt}</option>
                ))}
              </select>
              <select value={conciergeFilter} onChange={(e) => setConciergeFilter(e.target.value)}
                className="rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm">
                {conciergeOptions.map((opt) => (
                  <option key={opt} value={opt}>{opt === "all" ? "Todos los concierge" : opt}</option>
                ))}
              </select>
              <select value={languageFilter} onChange={(e) => setLanguageFilter(e.target.value)}
                className="rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm">
                {languageOptions.map((opt) => (
                  <option key={opt} value={opt}>{opt === "all" ? "Todos los idiomas" : opt}</option>
                ))}
              </select>
            </div>

            {loading ? (
              <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">Cargando feedback...</div>
            ) : (
              <>
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                  <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
                    <p className="text-sm text-stone-500">Total respuestas</p>
                    <p className="mt-2 text-3xl font-semibold">{total}</p>
                  </div>
                  <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
                    <p className="text-sm text-stone-500">Promedio general</p>
                    <p className="mt-2 text-3xl font-semibold">{avgScore}</p>
                  </div>
                  <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
                    <p className="text-sm text-stone-500">Promedio servicio</p>
                    <p className="mt-2 text-3xl font-semibold">{avgService}</p>
                  </div>
                  <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
                    <p className="text-sm text-stone-500">Promedio rapidez</p>
                    <p className="mt-2 text-3xl font-semibold">{avgSpeed}</p>
                  </div>
                </div>

                <div className="mt-6 grid gap-6 lg:grid-cols-2">
                  <BarChartCard title="Distribución de scores" data={scoreDistribution} />
                  <BarChartCard title="Destinos" data={destinationsData} />
                </div>
                <div className="mt-6 grid gap-6 lg:grid-cols-2">
                  <BarChartCard title="Concierge" data={conciergeData} />
                  <BarChartCard title="Idiomas" data={languageData} />
                </div>

                <div className="mt-6 grid gap-6 lg:grid-cols-2">
                  <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
                    <p className="text-lg font-semibold">Último feedback</p>
                    {latest ? (
                      <div className="mt-4 space-y-2 text-sm">
                        <p><span className="text-stone-500">Huésped:</span> <span className="font-semibold">{latest.guestName || "—"}</span></p>
                        <p><span className="text-stone-500">Viaje:</span> <span className="font-semibold">{latest.tripName || "—"}</span></p>
                        <p><span className="text-stone-500">Destino:</span> <span className="font-semibold">{latest.destination || "—"}</span></p>
                        <p><span className="text-stone-500">Score:</span> <span className="font-semibold">{latest.overallExperience || "—"}/10</span></p>
                        <p><span className="text-stone-500">Idioma:</span> <span className="font-semibold">{latest.language || "—"}</span></p>
                        {latest.overallReason && <p><span className="text-stone-500">Comentario:</span> <span className="font-semibold">{latest.overallReason}</span></p>}
                      </div>
                    ) : (
                      <p className="mt-4 text-sm text-stone-500">Sin feedback todavía.</p>
                    )}
                  </div>
                  <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
                    <p className="text-lg font-semibold">Resumen rápido</p>
                    <div className="mt-4 space-y-3 text-sm">
                      <div className="rounded-xl border border-stone-100 px-4 py-3">Usa filtros para ver resultados por destino, concierge o idioma.</div>
                      <div className="rounded-xl border border-stone-100 px-4 py-3">La distribución de scores te muestra si la operación está estable.</div>
                      <div className="rounded-xl border border-stone-100 px-4 py-3">Los comentarios recientes te ayudan a detectar fricciones repetidas.</div>
                    </div>
                  </div>
                </div>

                <div className="mt-6 rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
                  <p className="text-lg font-semibold mb-4">Comentarios recientes</p>
                  <div className="space-y-3">
                    {recentComments.length ? (
                      recentComments.slice(0, 10).map((item, idx) => (
                        <div key={idx} className="rounded-xl border border-stone-200 p-4">
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                            <div>
                              <p className="font-semibold">{item.guestName || "Sin nombre"}</p>
                              <p className="text-sm text-stone-500">{item.tripName || "Sin viaje"} · {item.destination || "—"}</p>
                            </div>
                            <div className="text-sm font-semibold">Score: {item.overallExperience || "—"}</div>
                          </div>
                          {item.overallReason ? <p className="mt-3 text-sm text-stone-700"><span className="font-semibold">Razón:</span> {item.overallReason}</p> : null}
                          {item.oneThing ? <p className="mt-2 text-sm text-stone-700"><span className="font-semibold">Mejorar:</span> {item.oneThing}</p> : null}
                          {item.stayNotes ? <p className="mt-2 text-sm text-stone-700"><span className="font-semibold">Notas:</span> {item.stayNotes}</p> : null}
                        </div>
                      ))
                    ) : (
                      <p className="text-sm text-stone-500">No hay comentarios todavía.</p>
                    )}
                  </div>
                </div>
              </>
            )}
          </>
        )}

      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════
   SOPORTE TÉCNICO
════════════════════════════════════════════════════════ */
const SOPORTE_API =
  import.meta.env.VITE_GAS_URL;

function SoportePage() {
  const [form, setForm]         = useState({ nombre: "", tipo: "", prioridad: "", titulo: "", descripcion: "" });
  const [saving, setSaving]     = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError]       = useState("");

  const set = (k, v) => setForm(p => ({ ...p, [k]: v }));

  const TIPOS = [
    { id: "bug",        label: "🐛 Bug",              desc: "Algo no funciona" },
    { id: "cambio",     label: "✏️ Modificación",     desc: "Cambiar algo existente" },
    { id: "nueva",      label: "✨ Nueva función",     desc: "Agregar algo nuevo" },
    { id: "pregunta",   label: "❓ Pregunta",          desc: "Duda o consulta" },
    { id: "otro",       label: "📌 Otro",              desc: "" },
  ];
  const PRIORIDADES = [
    { id: "alta",   label: "🔴 Alta",   desc: "Bloquea el trabajo" },
    { id: "media",  label: "🟡 Media",  desc: "Molesta pero funciona" },
    { id: "baja",   label: "🟢 Baja",   desc: "Cuando puedas" },
  ];

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.tipo || !form.prioridad || !form.titulo.trim() || !form.descripcion.trim()) {
      setError("Por favor llena todos los campos obligatorios.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      const res = await fetch(SOPORTE_API, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "soporte",
          payload: { ...form, timestamp: new Date().toISOString() },
        }),
      });
      const text = await res.text();
      // Accept ok:true OR any 2xx (GAS may not have the action yet)
      let json = null;
      try { json = JSON.parse(text); } catch {}
      if (json?.ok === false) throw new Error(json.error || "Error al enviar");
      setSubmitted(true);
    } catch (err) {
      // Fallback: open mailto so the message still reaches Michel
      const subject = encodeURIComponent(`[${form.prioridad}] ${form.tipo}: ${form.titulo}`);
      const body    = encodeURIComponent(`De: ${form.nombre || "Anónimo"}\n\n${form.descripcion}`);
      window.open(`mailto:michel@two.travel?subject=${subject}&body=${body}`, "_blank");
      setSubmitted(true);
    } finally {
      setSaving(false);
    }
  };

  if (submitted) return (
    <div className="min-h-screen bg-stone-50 flex items-center justify-center px-4">
      <div className="bg-white rounded-[28px] border border-stone-200 shadow-sm p-10 max-w-md w-full text-center">
        <div className="mx-auto mb-5 h-14 w-14 rounded-full bg-emerald-600 flex items-center justify-center text-white text-2xl">✓</div>
        <h2 className="text-2xl font-semibold text-stone-800 mb-2">Caso enviado</h2>
        <p className="text-sm text-stone-500 mb-6">Michel recibirá la notificación por correo.</p>
        <button onClick={() => setSubmitted(false)}
          className="text-sm text-stone-500 underline underline-offset-2 hover:text-stone-800">
          Crear otro caso
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-stone-50 text-stone-800 px-4 py-10">
      <div className="mx-auto max-w-2xl space-y-6">

        {/* Header */}
        <div className="rounded-[28px] border border-stone-200 bg-white p-8 shadow-sm">
          <p className="text-[10px] uppercase tracking-[0.32em] text-stone-400">Two Travel</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-stone-800">Soporte técnico</h1>
          <p className="mt-2 text-sm text-stone-500 leading-6">
            Reporta un bug, pide un cambio o sugiere algo nuevo. Michel recibe un correo con cada caso.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">

          {/* Nombre */}
          <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
            <label className="block text-sm font-medium text-stone-700 mb-2">Tu nombre</label>
            <input
              value={form.nombre}
              onChange={e => set("nombre", e.target.value)}
              placeholder="¿Quién reporta esto?"
              className="w-full rounded-[14px] border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-800 outline-none focus:border-stone-400 focus:bg-white transition"
            />
          </div>

          {/* Tipo */}
          <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
            <label className="block text-sm font-medium text-stone-700 mb-3">Tipo de caso <span className="text-red-400">*</span></label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {TIPOS.map(t => (
                <button key={t.id} type="button" onClick={() => set("tipo", t.id)}
                  className={`rounded-[14px] border px-4 py-3 text-left text-sm transition ${
                    form.tipo === t.id
                      ? "border-stone-800 bg-stone-100 text-stone-900"
                      : "border-stone-200 bg-white text-stone-600 hover:bg-stone-50"
                  }`}>
                  <div className="font-medium">{t.label}</div>
                  {t.desc && <div className="text-[11px] text-stone-400 mt-0.5">{t.desc}</div>}
                </button>
              ))}
            </div>
          </div>

          {/* Prioridad */}
          <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm">
            <label className="block text-sm font-medium text-stone-700 mb-3">Prioridad <span className="text-red-400">*</span></label>
            <div className="grid grid-cols-3 gap-2">
              {PRIORIDADES.map(p => (
                <button key={p.id} type="button" onClick={() => set("prioridad", p.id)}
                  className={`rounded-[14px] border px-4 py-3 text-left text-sm transition ${
                    form.prioridad === p.id
                      ? "border-stone-800 bg-stone-100 text-stone-900"
                      : "border-stone-200 bg-white text-stone-600 hover:bg-stone-50"
                  }`}>
                  <div className="font-medium">{p.label}</div>
                  <div className="text-[11px] text-stone-400 mt-0.5">{p.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Título + Descripción */}
          <div className="rounded-[24px] border border-stone-200 bg-white p-6 shadow-sm space-y-4">
            <div>
              <label className="block text-sm font-medium text-stone-700 mb-2">Título del caso <span className="text-red-400">*</span></label>
              <input
                value={form.titulo}
                onChange={e => set("titulo", e.target.value)}
                placeholder="Resume el problema en una línea"
                className="w-full rounded-[14px] border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-800 outline-none focus:border-stone-400 focus:bg-white transition"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-stone-700 mb-2">Descripción <span className="text-red-400">*</span></label>
              <textarea
                value={form.descripcion}
                onChange={e => set("descripcion", e.target.value)}
                rows={5}
                placeholder="Explica qué pasó, en qué página, qué esperabas que pasara…"
                className="w-full rounded-[14px] border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-800 placeholder:text-stone-400 outline-none focus:border-stone-400 focus:bg-white transition resize-none"
              />
            </div>
          </div>

          {error && (
            <p className="text-sm text-red-500 px-2">{error}</p>
          )}

          <button type="submit" disabled={saving}
            className="w-full rounded-full bg-stone-800 py-3.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50">
            {saving ? "Enviando…" : "Enviar caso"}
          </button>

        </form>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════
   SOPORTE DASHBOARD
════════════════════════════════════════════════════════ */
const STATUS_COLORS = {
  abierto:      "bg-red-100 text-red-700",
  "en progreso":"bg-amber-100 text-amber-700",
  cerrado:      "bg-emerald-100 text-emerald-700",
};
const PRIORITY_COLORS = {
  alta:  "bg-red-100 text-red-700",
  media: "bg-amber-100 text-amber-700",
  baja:  "bg-emerald-100 text-emerald-700",
};
const TIPO_LABELS = {
  bug:      "🐛 Bug",
  cambio:   "✏️ Modificación",
  nueva:    "✨ Nueva función",
  pregunta: "❓ Pregunta",
  otro:     "📌 Otro",
};

function SoporteDashboard() {
  const [cases, setCases]         = useState([]);
  const [loading, setLoading]     = useState(true);
  const [error, setError]         = useState("");
  const [selected, setSelected]   = useState(null);
  const [filterStatus, setFilter] = useState("todos");
  const [updatingId, setUpdatingId] = useState(null);
  const [showClosed, setShowClosed] = useState(false);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const res  = await fetch(SOPORTE_API, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "listSoporte" }),
      });
      const json = await res.json();
      if (json.ok === false) throw new Error(json.error || "Error");
      setCases(json.data || []);
    } catch (e) {
      setError("No se pudo cargar los casos. Verifica el Apps Script.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const updateStatus = async (caso, newStatus) => {
    setUpdatingId(caso.id);
    try {
      await fetch(SOPORTE_API, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "updateSoporte", id: caso.id, updates: { status: newStatus } }),
      });
      setCases(prev => prev.map(c => c.id === caso.id ? { ...c, status: newStatus } : c));
      if (selected?.id === caso.id) setSelected(s => ({ ...s, status: newStatus }));
    } catch {}
    setUpdatingId(null);
  };

  const filtered = cases.filter(c => {
    const st = c.status || "abierto";
    if (!showClosed && st === "cerrado") return false;
    if (filterStatus !== "todos" && st !== filterStatus) return false;
    return true;
  });

  const counts = {
    todos:        cases.length,
    abierto:      cases.filter(c => (c.status || "abierto") === "abierto").length,
    "en progreso":cases.filter(c => (c.status || "abierto") === "en progreso").length,
    cerrado:      cases.filter(c => (c.status || "abierto") === "cerrado").length,
  };

  return (
    <div className="min-h-screen bg-stone-50">
      {/* Header */}
      <div className="bg-white border-b border-stone-200 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <a href="/menu.html" className="text-stone-400 hover:text-stone-700 text-sm">← Menú</a>
          <span className="text-stone-300">|</span>
          <h1 className="text-base font-semibold text-stone-800">🛠 Soporte Técnico</h1>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={load}
            className="px-3 py-1.5 text-xs border border-stone-200 rounded-lg text-stone-500 hover:bg-stone-50 transition">
            ↻ Actualizar
          </button>
          <button onClick={() => setShowClosed(v => !v)}
            className={`px-3 py-1.5 text-xs border rounded-lg transition ${showClosed ? "bg-stone-200 text-stone-600 border-stone-300" : "bg-white border-stone-200 text-stone-400 hover:bg-stone-50"}`}>
            {showClosed
              ? `Ocultar cerrados (${cases.filter(c=>(c.status||"abierto")==="cerrado").length})`
              : `+ Mostrar cerrados (${cases.filter(c=>(c.status||"abierto")==="cerrado").length})`}
          </button>
          <a href="/?mode=soporte" target="_blank" rel="noreferrer"
            className="px-3 py-1.5 text-xs bg-stone-800 text-white rounded-lg hover:opacity-90 transition font-medium">
            + Nuevo caso
          </a>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 py-6">
        {/* Stats row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
          {[
            { key: "todos",         label: "Total",       icon: "📋", color: "border-stone-200 bg-white" },
            { key: "abierto",       label: "Abiertos",    icon: "🔴", color: "border-red-200 bg-red-50" },
            { key: "en progreso",   label: "En progreso", icon: "🟡", color: "border-amber-200 bg-amber-50" },
            { key: "cerrado",       label: "Cerrados",    icon: "🟢", color: "border-emerald-200 bg-emerald-50" },
          ].map(s => (
            <button key={s.key} onClick={() => setFilter(s.key)}
              className={`rounded-xl border p-4 text-left transition hover:opacity-80 ${s.color} ${filterStatus === s.key ? "ring-2 ring-stone-400" : ""}`}>
              <div className="text-xl mb-1">{s.icon}</div>
              <div className="text-2xl font-bold text-stone-800">{counts[s.key]}</div>
              <div className="text-xs text-stone-500">{s.label}</div>
            </button>
          ))}
        </div>

        {loading && (
          <div className="text-center py-16 text-stone-400 text-sm">Cargando casos…</div>
        )}
        {error && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-600 mb-4">
            {error}
            <button onClick={load} className="ml-3 underline">Reintentar</button>
          </div>
        )}

        {!loading && !error && (
          <div className="flex gap-4">
            {/* Cases list */}
            <div className="flex-1 min-w-0">
              {filtered.length === 0 ? (
                <div className="bg-white rounded-xl border border-stone-200 p-10 text-center text-stone-400 text-sm">
                  No hay casos {filterStatus !== "todos" ? `con estado "${filterStatus}"` : ""}.
                </div>
              ) : (
                <div className="space-y-2">
                  {filtered.map(c => {
                    const status = c.status || "abierto";
                    const isOpen = selected?.id === c.id;
                    return (
                      <div key={c.id}
                        onClick={() => setSelected(isOpen ? null : c)}
                        className={`bg-white rounded-xl border cursor-pointer transition hover:shadow-sm ${isOpen ? "border-stone-400 shadow-sm" : "border-stone-200"}`}>
                        <div className="px-4 py-3 flex items-start justify-between gap-3">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap mb-1">
                              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${STATUS_COLORS[status]}`}>
                                {status.charAt(0).toUpperCase() + status.slice(1)}
                              </span>
                              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${PRIORITY_COLORS[c.prioridad] || "bg-stone-100 text-stone-500"}`}>
                                {c.prioridad ? c.prioridad.charAt(0).toUpperCase() + c.prioridad.slice(1) : "—"}
                              </span>
                              <span className="text-[10px] text-stone-400">
                                {TIPO_LABELS[c.tipo] || c.tipo}
                              </span>
                            </div>
                            <p className="text-sm font-medium text-stone-800 truncate">{c.titulo || "Sin título"}</p>
                            <p className="text-xs text-stone-400 mt-0.5">
                              {c.nombre || "Anónimo"} · {c.timestamp ? new Date(c.timestamp).toLocaleDateString("es-CO", { day:"2-digit", month:"short", year:"numeric" }) : "—"}
                            </p>
                          </div>
                          <span className="text-stone-300 text-xs mt-1">{isOpen ? "▲" : "▼"}</span>
                        </div>

                        {/* Expanded detail */}
                        {isOpen && (
                          <div className="border-t border-stone-100 px-4 py-3" onClick={e => e.stopPropagation()}>
                            <p className="text-sm text-stone-600 mb-3 whitespace-pre-wrap">{c.descripcion || "Sin descripción."}</p>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs text-stone-400 mr-1">Cambiar estado:</span>
                              {["abierto","en progreso","cerrado"].map(s => (
                                <button key={s} disabled={updatingId === c.id || status === s}
                                  onClick={() => updateStatus(c, s)}
                                  className={`px-2.5 py-1 text-xs rounded-lg border transition disabled:opacity-40 ${STATUS_COLORS[s] || "bg-stone-50 text-stone-500 border-stone-200"} border-transparent`}>
                                  {s.charAt(0).toUpperCase() + s.slice(1)}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════
   KPI DASHBOARD  (?mode=kpi)
   Reads kickoffs from sheet, calculates all KPIs client-side.
   No additional GAS needed.
════════════════════════════════════════════════════════ */
const CONCIERGE_NAMES = [
  "Carolina Lopez","Daniela Becerra",
  "Nataly Cruz","Giulia Lorini Serrato","Natalia Peniche",
  "Patricia Capistran",
];
// Email map for task assignment
const CONCIERGE_EMAILS = {
  "Carolina Lopez":        "caro@two.travel",
  "Daniela Becerra":       "daniela@two.travel",
  "Nataly Cruz":           "nataly@two.travel",
  "Giulia Lorini Serrato": "giulia@two.travel",
  "Natalia Peniche":       "natalia@two.travel",
  "Patricia Capistran":    "patricia@two.travel",
};

// ── Full team organized by area ───────────────────────────────────────────────
const TEAM_AREAS = [
  { key:"concierge", label:"Concierge",  color:"#2563EB", members:[
    { name:"Carolina Lopez",        email:"caro@two.travel" },
    { name:"Daniela Becerra",       email:"daniela@two.travel" },
    { name:"Nataly Cruz",           email:"nataly@two.travel" },
    { name:"Giulia Lorini Serrato", email:"giulia@two.travel" },
    { name:"Natalia Peniche",       email:"natalia@two.travel" },
    { name:"Patricia Capistran",   email:"patricia@two.travel" },
    { name:"Yoyaro",                email:"yoyaro@two.travel" },
  ]},
  { key:"bodas",     label:"Bodas",      color:"#DB2777", members:[
    { name:"Alexandra",    email:"alexandra@two.travel" },
    { name:"Angelica",     email:"angelica@two.travel" },
    { name:"Laura Ospina", email:"laura@two.travel" },
  ]},
  { key:"finanzas",  label:"Finanzas",   color:"#059669", members:[
    { name:"Lyna Atencio",         email:"lyna@two.travel" },
    { name:"Mario Padilla",        email:"mario@two.travel" },
    { name:"Mariangel De la Rosa", email:"mariangel@two.travel" },
    { name:"Sebastian Anibal",     email:"sebastian@two.travel" },
  ]},
  { key:"ventas",    label:"Ventas",     color:"#0891B2", members:[
    { name:"Ross Neely", email:"ross@two.travel" },
  ]},
  { key:"marketing", label:"Marketing",  color:"#7C3AED", members:[
    { name:"Juan Arenas",       email:"juan@two.travel" },
    { name:"Valentina Bedoya",  email:"valeria@two.travel" },
  ]},
  { key:"logistica", label:"Logística",  color:"#D97706", members:[
    { name:"Xile", email:"xile@two.travel" },
  ]},
  { key:"admin",     label:"Admin",      color:"#374151", members:[
    { name:"Ray Kanevsky",  email:"ray@two.travel" },
    { name:"Michel Sanchez",email:"michel@two.travel" },
  ]},
];
const TEAM_ALL = TEAM_AREAS.flatMap(a => a.members.map(m => ({ ...m, area:a.key, areaLabel:a.label, areaColor:a.color })));
const TEAM_EMAIL_MAP = Object.fromEntries(TEAM_ALL.map(m => [m.name, m.email]));
const teamMemberInfo = name => TEAM_ALL.find(m => m.name === name);
// City map for KPI breakdown
const CONCIERGE_CITIES = {
  "Carolina Lopez":        "CTG",
  "Daniela Becerra":       "MDE",
  "Nataly Cruz":           "CDMX",
  "Giulia Lorini Serrato": "CDMX",
  "Natalia Peniche":       "CDMX",
};

// KPI export presets — each defines which columns to include
const KPI_EXPORT_TYPES = {
  all:      { label: "📊 Completo",    emoji: "📊", cols: ["id","guestName","tripName","city","concierge","status","clientType","arrivalDate","departureDate","services","revenue","rating","createdAt"] },
  ratings:  { label: "⭐ Ratings",     emoji: "⭐", cols: ["guestName","tripName","city","concierge","arrivalDate","rating","createdAt"] },
  revenue:  { label: "💰 Revenue",     emoji: "💰", cols: ["guestName","tripName","city","concierge","arrivalDate","departureDate","services","revenue","status"] },
  services: { label: "🛎 Servicios",   emoji: "🛎", cols: ["guestName","tripName","city","concierge","services","status","arrivalDate"] },
  feedback: { label: "💬 Feedback",    emoji: "💬", cols: ["guestName","tripName","city","concierge","rating","status","arrivalDate","createdAt"] },
};

const COL_HEADERS = {
  id: "ID", guestName: "Huésped", tripName: "Viaje", city: "Ciudad",
  concierge: "Concierge", status: "Estado", clientType: "Tipo",
  arrivalDate: "Llegada", departureDate: "Salida", services: "Servicios",
  revenue: "Revenue USD", rating: "Rating ⭐", createdAt: "Creado",
};

function exportKpiCsv(kickoffs, period = "all", conciergeFilter = "all", kpiType = "all") {
  const now = new Date();
  const filtered = kickoffs.filter(k => {
    if (period !== "all") {
      const d = new Date(k.createdAt || "");
      if (isNaN(d)) return false;
      const diffDays = (now - d) / 86400000;
      if (period === "week"  && diffDays > 7)  return false;
      if (period === "month" && diffDays > 30) return false;
    }
    if (conciergeFilter !== "all") {
      const names = String(k.assignedConcierge || k.assignedConciergeName || "").split(",").map(s=>s.trim());
      if (!names.includes(conciergeFilter)) return false;
    }
    // For ratings export: only include rows that have a rating
    if (kpiType === "ratings" || kpiType === "feedback") {
      if (!k.conciergeRating) return false;
    }
    return true;
  });

  const preset = KPI_EXPORT_TYPES[kpiType] || KPI_EXPORT_TYPES.all;
  const cols   = preset.cols;

  const getVal = (k, col) => {
    const cart = Array.isArray(k.cart) ? k.cart
      : (typeof k.cart === "string" ? (() => { try { return JSON.parse(k.cart); } catch { return []; } })() : []);
    const confirmedCart = cart.filter(it => it.confirmed !== false);
    switch (col) {
      case "id":           return k.id || "";
      case "guestName":    return k.guestName || "";
      case "tripName":     return k.tripName || "";
      case "city":         return k.city || "";
      case "concierge":    return (k.assignedConcierge || k.assignedConciergeName || "").split(",").map(s=>s.trim()).join(" / ");
      case "status":       return k.status || "";
      case "clientType":   return k.clientType || "1";
      case "arrivalDate":  return k.arrivalDate || "";
      case "departureDate":return k.departureDate || "";
      case "services":     return confirmedCart.length;
      case "revenue":      return confirmedCart.reduce((s, it) => s + Number(it.priceUsd || it.price_tier_1 || it.price || 0), 0).toFixed(0);
      case "rating": {
        try {
          const cr = (()=>{ try { return JSON.parse(k.cityRatings||"[]"); } catch { return []; } })().filter(r => Number(r.rating) > 0);
          if (cr.length) return (cr.reduce((s,r) => s+Number(r.rating),0)/cr.length).toFixed(1);
        } catch {}
        return k.conciergeRating || "";
      }
      case "createdAt":    return (k.createdAt || "").slice(0, 10);
      default:             return "";
    }
  };

  const headers = cols.map(c => COL_HEADERS[c] || c);
  const rows    = filtered.map(k => cols.map(c => getVal(k, c)));

  const csv = [headers, ...rows]
    .map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(","))
    .join("\n");

  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a");
  a.href     = url;
  const suffix = conciergeFilter !== "all" ? `_${conciergeFilter.split(" ")[0]}` : "";
  const typeSuffix = kpiType !== "all" ? `_${kpiType}` : "";
  a.download = `TwoTravel_KPI${typeSuffix}${suffix}_${period}_${now.toISOString().slice(0,10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/* ════════════════════════════════════════════════════════
   TASK TRACKER  (?mode=tasks)
   Tasks stored in Supabase `tasks` table.
════════════════════════════════════════════════════════ */
const taskInitials = name => (name||"?").split(" ").slice(0,2).map(w=>w[0]).join("").toUpperCase();
const taskAvatarColor = name => teamMemberInfo(name)?.areaColor ?? "#374151";
const BODAS_FASES_TT = new Set(["Onboarding","Planning","Pre-Wedding","Wedding Day","Post-Wedding"]);
const BODAS_MEMBER_SET = new Set((TEAM_AREAS.find(a=>a.key==="bodas")?.members||[]).map(m=>m.name));
const isBodaTask = t =>
  t.source==="bodas" ||
  BODAS_FASES_TT.has(t.fase) ||
  String(t.kickoffId||"").startsWith("boda_") ||
  (t.assignedTo||"").split(/[,;]/).map(s=>s.trim()).some(n=>BODAS_MEMBER_SET.has(n));

const TASK_STATUSES = [
  { value:"backlog",     label:"Backlog",      color:"#9CA3AF", bg:"#F3F4F6" },
  { value:"pendiente",   label:"Pendiente",    color:"#6B7280", bg:"#F9FAFB" },
  { value:"en_proceso",  label:"En proceso",   color:"#2563EB", bg:"#EFF6FF" },
  { value:"esperando",   label:"Esperando",    color:"#D97706", bg:"#FFFBEB" },
  { value:"en_revision", label:"En revisión",  color:"#7C3AED", bg:"#F5F3FF" },
  { value:"completado",  label:"Completado",   color:"#059669", bg:"#ECFDF5" },
];
const normStatus = s => ({ pending:"pendiente", in_progress:"en_proceso", blocked:"esperando", completed:"completado", late:"pendiente" }[s] || s || "pendiente");
const isDone = s => s==="completado" || s==="completed";
const statusMeta = s => TASK_STATUSES.find(x=>x.value===normStatus(s)) || TASK_STATUSES[1];

function TaskTracker({ currentUser }) {
  const [tasks,    setTasks]    = useState([]);
  const [projects, setProjects] = useState([]);
  const [kickoffs, setKickoffs] = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [activeTab, setActiveTab] = useState("dashboard");
  const [showForm, setShowForm] = useState(false);
  const [showProjectForm, setShowProjectForm] = useState(false);
  const [saving,   setSaving]   = useState(false);
  const [filterArea,    setFilterArea]    = useState("all");
  const [filterPerson,  setFilterPerson]  = useState("all");
  const [filterKickoff, setFilterKickoff] = useState("all");
  const [showDone,  setShowDone]  = useState(false);
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState({
    taskName:"", description:"", assignedTo:"", assignedEmail:"",
    dueDate:"", status:"pendiente", priority:"media",
    projectId:"", projectName:"", area:"", notes:"", kickoffId:"", kickoffName:"",
  });
  const [pForm, setPForm] = useState({ name:"", description:"", area:"", responsable:"", targetDate:"", progress:0 });
  const [weekOffset, setWeekOffset] = useState(0);
  const [monthOffset, setMonthOffset] = useState(0);
  const [dayModal,    setDayModal]    = useState(null);
  const [editTask,    setEditTask]    = useState(null);
  const [todayPlan,   setTodayPlan]   = useState(() => {
    try {
      const d = new Date();
      const tk = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
      const s = localStorage.getItem(`tt_plan_${tk}_${currentUser?.email||""}`);
      return new Set(s ? JSON.parse(s) : []);
    } catch { return new Set(); }
  });
  const setF = (k,v) => setForm(p=>({...p,[k]:v}));
  const setPF = (k,v) => setPForm(p=>({...p,[k]:v}));
  const toggleTodayPlan = id => {
    setTodayPlan(prev => {
      const d = new Date();
      const tk = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      try { localStorage.setItem(`tt_plan_${tk}_${currentUser?.email||""}`, JSON.stringify([...next])); } catch {}
      return next;
    });
  };

  const load = async () => {
    setLoading(true); setLoadError("");
    const [tasksRes, projRes] = await Promise.all([
      supabase.from("tasks").select("*").order("created_at",{ascending:false}),
      supabase.from("projects").select("*").order("created_at",{ascending:false}),
    ]);
    if (tasksRes.error) setLoadError(tasksRes.error.message);
    else {
      const BODAS_FASES = new Set(["Onboarding","Planning","Pre-Wedding","Wedding Day","Post-Wedding"]);
      setTasks((tasksRes.data||[]).filter(r=>r.id!=="__boda_template__").map(r=>{
        const d = { id:r.id, ...(r.data||{}) };
        // bodas-source always wins regardless of stored area
        if (d.source==="bodas" || BODAS_FASES.has(d.fase)) {
          d.area = "bodas";
        } else if (!d.area) {
          d.area = teamMemberInfo(d.assignedTo)?.area || "";
        }
        return d;
      }));
    }
    if (!projRes.error) setProjects((projRes.data||[]).map(r=>({id:r.id,...(r.data||{})})));
    setLoading(false);
  };

  useEffect(() => {
    load();
    fetchKickoffsFromSheet()
      .then(d => setKickoffs(
        (Array.isArray(d)?d:[]).filter(k=>k.status!=="done"&&k.status!=="cerrado")
          .sort((a,b)=>(a.guestName||"").localeCompare(b.guestName||""))
      )).catch(()=>{});
  }, []);

  const saveTask = async () => {
    if (!form.taskName.trim()||!form.assignedTo) return alert("Llena nombre y asignado.");
    setSaving(true);
    const id = "task_"+Date.now().toString(36);
    const areaInfo = teamMemberInfo(form.assignedTo);
    const payload = { ...form, id,
      assignedEmail: form.assignedEmail||TEAM_EMAIL_MAP[form.assignedTo]||"",
      area: form.area||areaInfo?.area||"",
      status: form.status||"pendiente",
      createdAt: new Date().toISOString(),
      createdBy: currentUser?.name||"",
    };
    const { error } = await supabase.from("tasks").insert({ id, data: payload });
    if (error) { alert("Error: "+error.message); setSaving(false); return; }
    setForm({ taskName:"", description:"", assignedTo:"", assignedEmail:"", dueDate:"", status:"pendiente", priority:"media", projectId:"", projectName:"", area:"", notes:"", kickoffId:"", kickoffName:"" });
    setShowForm(false);
    setTasks(prev=>[payload,...prev]);
    setSaving(false);
  };

  const saveProject = async () => {
    if (!pForm.name.trim()) return alert("Llena el nombre del proyecto.");
    setSaving(true);
    const id = "proj_"+Date.now().toString(36);
    const payload = { ...pForm, id, status:"en_proceso", createdAt:new Date().toISOString(), createdBy:currentUser?.name||"" };
    const { error } = await supabase.from("projects").insert({ id, data: payload });
    if (error) { alert("Error: "+error.message); setSaving(false); return; }
    setProjects(prev=>[payload,...prev]);
    setPForm({ name:"", description:"", area:"", responsable:"", targetDate:"", progress:0 });
    setShowProjectForm(false);
    setSaving(false);
  };

  const updateTask = async (id, updates) => {
    setTasks(prev=>prev.map(t=>t.id===id?{...t,...updates}:t));
    const { data:ex } = await supabase.from("tasks").select("data").eq("id",id).single();
    const merged = { ...(ex?.data||{}), ...updates,
      ...(isDone(updates.status)?{completedAt:new Date().toISOString()}:{}),
    };
    await supabase.from("tasks").update({data:merged}).eq("id",id);
  };

  const updateProject = async (id, updates) => {
    setProjects(prev=>prev.map(p=>p.id===id?{...p,...updates}:p));
    const { data:ex } = await supabase.from("projects").select("data").eq("id",id).single();
    await supabase.from("projects").update({data:{...(ex?.data||{}),...updates}}).eq("id",id);
  };

  // Time buckets
  const now = new Date(); now.setHours(0,0,0,0);
  const tmr = new Date(now); tmr.setDate(tmr.getDate()+1);
  const nxt7 = new Date(now); nxt7.setDate(nxt7.getDate()+7);

  const pendingTasks = tasks.filter(t=>!isDone(t.status)&&!isBodaTask(t));
  const visible = tasks.filter(t=>{
    if (filterArea!=="all") {
      if (isBodaTask(t)) { if (filterArea!=="bodas") return false; }
      else { if (t.area!==filterArea) return false; }
    } else {
      if (isBodaTask(t)) return false; // bodas have their own panel
    }
    if (filterPerson!=="all"&&t.assignedTo!==filterPerson) return false;
    if (filterKickoff!=="all"&&(t.kickoffName||t.kickoffId)!==filterKickoff) return false;
    return true;
  });
  const atrasadas  = visible.filter(t=>!isDone(t.status)&&t.dueDate&&new Date(t.dueDate)<now);
  const hoy        = visible.filter(t=>!isDone(t.status)&&t.dueDate&&new Date(t.dueDate)>=now&&new Date(t.dueDate)<tmr);
  const proximas   = visible.filter(t=>!isDone(t.status)&&(!t.dueDate||new Date(t.dueDate)>=tmr));
  const terminadas = visible.filter(t=>isDone(t.status));

  const pendingBodas = tasks.filter(t=>!isDone(t.status)&&isBodaTask(t));

  // Dashboard stats — respect filterArea so area chips filter the dashboard
  const dashBase = filterArea==="all" ? pendingTasks
    : filterArea==="bodas" ? pendingBodas
    : pendingTasks.filter(t=>t.area===filterArea);
  const allAtrasadas  = dashBase.filter(t=>t.dueDate&&new Date(t.dueDate)<now);
  const allHoy        = dashBase.filter(t=>t.dueDate&&new Date(t.dueDate)>=now&&new Date(t.dueDate)<tmr);
  const allSemana     = dashBase.filter(t=>t.dueDate&&new Date(t.dueDate)>=now&&new Date(t.dueDate)<nxt7);
  const allBloqueadas = dashBase.filter(t=>normStatus(t.status)==="esperando");

  // Bodas clientes for kickoff filter (tasks with kickoffName)
  const bodaClientes = [...new Set(tasks.filter(t=>t.kickoffName||t.kickoffId).map(t=>t.kickoffName||t.kickoffId).filter(Boolean))].sort();

  const workloadMap = {};
  dashBase.forEach(t=>{if(t.assignedTo) workloadMap[t.assignedTo]=(workloadMap[t.assignedTo]||0)+1;});
  const workload = TEAM_ALL.filter(m=>workloadMap[m.name]).map(m=>({name:m.name,color:m.areaColor,count:workloadMap[m.name]})).sort((a,b)=>b.count-a.count);

  const todayCounts = {};
  allHoy.forEach(t=>{if(t.assignedTo) todayCounts[t.assignedTo]=(todayCounts[t.assignedTo]||0)+1;});

  // Mis tareas
  const myName = currentUser?.name;
  const misTareas = myName ? tasks.filter(t=>t.assignedTo===myName) : [];
  const misAtrasadas = misTareas.filter(t=>!isDone(t.status)&&t.dueDate&&new Date(t.dueDate)<now);
  const misHoy       = misTareas.filter(t=>!isDone(t.status)&&t.dueDate&&new Date(t.dueDate)>=now&&new Date(t.dueDate)<tmr);
  const misSemana    = misTareas.filter(t=>!isDone(t.status)&&t.dueDate&&new Date(t.dueDate)>=tmr&&new Date(t.dueDate)<nxt7);
  const misProximas  = misTareas.filter(t=>!isDone(t.status)&&(!t.dueDate||new Date(t.dueDate)>=nxt7));

  const projectTaskCount = pid => tasks.filter(t=>t.projectId===pid).length;
  const projectDoneCount = pid => tasks.filter(t=>t.projectId===pid&&isDone(t.status)).length;

  const TABS = [
    { key:"dashboard", label:"Dashboard" },
    { key:"projects",  label:"Proyectos" },
    { key:"all",       label:"Todas" },
    { key:"week",      label:"Mes" },
    { key:"mine",      label:"Mis tareas" },
  ];

  const inp = { marginTop:4, width:"100%", border:"1px solid var(--border)", borderRadius:"var(--radius-sm)", padding:"7px 10px", fontSize:12.5, background:"var(--surface)", boxSizing:"border-box" };
  const lbl = { fontSize:11, color:"var(--text-3)", fontWeight:500 };

  return (
    <div style={{minHeight:"100vh",background:"var(--bg)"}}>
      {/* ── Header ── */}
      <header className="tt-topbar">
        <div style={{display:"flex",alignItems:"center",gap:16}}>
          <a href="/menu.html" style={{fontSize:12,color:"var(--text-3)",textDecoration:"none",fontWeight:500}}>← Menú</a>
          <span style={{width:1,height:14,background:"var(--border)",display:"inline-block"}}/>
          <span style={{fontSize:13,fontWeight:600,color:"var(--text-1)"}}>Two Travel HQ</span>
          <span style={{fontSize:11,fontWeight:500,background:"var(--border-soft)",color:"var(--text-3)",padding:"2px 8px",borderRadius:3}}>
            {pendingTasks.length} activas
          </span>
        </div>
        <div style={{display:"flex",alignItems:"center",gap:8}}>
          <button onClick={load} style={{fontSize:12,color:"var(--text-3)",background:"none",border:"none",cursor:"pointer",padding:"4px 8px"}}>↻</button>
          {activeTab==="projects"
            ? <button onClick={()=>setShowProjectForm(v=>!v)} className="tt-btn-primary">+ Proyecto</button>
            : <button onClick={()=>setShowForm(v=>!v)} className="tt-btn-primary">+ Tarea</button>}
        </div>
      </header>

      {/* ── Tab bar ── */}
      <div style={{borderBottom:"1px solid var(--border)",background:"var(--surface)"}}>
        <div className="max-w-5xl mx-auto" style={{display:"flex",paddingLeft:24,paddingRight:24}}>
          {TABS.map(tab=>(
            <button key={tab.key} onClick={()=>setActiveTab(tab.key)}
              style={{padding:"11px 16px",fontSize:12.5,fontWeight:activeTab===tab.key?600:500,
                color:activeTab===tab.key?"var(--text-1)":"var(--text-3)",
                background:"none",border:"none",cursor:"pointer",whiteSpace:"nowrap",
                borderBottom:activeTab===tab.key?"2px solid #111":"2px solid transparent",transition:"all .12s"}}>
              {tab.label}
              {tab.key==="mine"&&myName&&misTareas.filter(t=>!isDone(t.status)).length>0&&(
                <span style={{marginLeft:5,fontSize:10,fontWeight:700,background:"#DC2626",color:"#fff",borderRadius:10,padding:"1px 6px"}}>
                  {misAtrasadas.length+misHoy.length}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-6 py-6" style={{display:"flex",flexDirection:"column",gap:14}}>

        {loadError && <div style={{background:"#FEF2F2",border:"1px solid #FCA5A5",borderRadius:"var(--radius-md)",padding:"10px 14px",fontSize:12,color:"#B91C1C"}}>{loadError}</div>}

        {/* ── New Task Form ── */}
        {showForm && (
          <div className="tt-card" style={{padding:20,display:"flex",flexDirection:"column",gap:14}}>
            <p style={{fontSize:12,fontWeight:600,color:"var(--text-1)",margin:0}}>Nueva tarea</p>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
              <div style={{gridColumn:"1/-1"}}>
                <label style={lbl}>Nombre *</label>
                <input value={form.taskName} onChange={e=>setF("taskName",e.target.value)} style={inp} placeholder="Ej: Confirmar reserva Celele"/>
              </div>
              <div style={{gridColumn:"1/-1"}}>
                <label style={lbl}>Descripción</label>
                <textarea value={form.description} onChange={e=>setF("description",e.target.value)} rows={2}
                  style={{...inp,resize:"none"}} placeholder="Detalles, contexto, links…"/>
              </div>
              <div>
                <label style={lbl}>Asignado a *</label>
                <select value={form.assignedTo} onChange={e=>{const info=teamMemberInfo(e.target.value);setF("assignedTo",e.target.value);setF("assignedEmail",TEAM_EMAIL_MAP[e.target.value]||"");setF("area",info?.area||"");}} style={inp}>
                  <option value="">Seleccionar…</option>
                  {TEAM_AREAS.map(a=><optgroup key={a.key} label={a.label}>{a.members.map(m=><option key={m.name} value={m.name}>{m.name}</option>)}</optgroup>)}
                </select>
              </div>
              <div>
                <label style={lbl}>Estado</label>
                <select value={form.status} onChange={e=>setF("status",e.target.value)} style={inp}>
                  {TASK_STATUSES.map(s=><option key={s.value} value={s.value}>{s.label}</option>)}
                </select>
              </div>
              <div>
                <label style={lbl}>Fecha límite</label>
                <input type="date" value={form.dueDate} onChange={e=>setF("dueDate",e.target.value)} style={{...inp,background:"var(--surface)"}}/>
              </div>
              <div>
                <label style={lbl}>Prioridad</label>
                <select value={form.priority} onChange={e=>setF("priority",e.target.value)} style={inp}>
                  <option value="urgente">🔴 Urgente</option>
                  <option value="alta">Alta</option>
                  <option value="media">Media</option>
                  <option value="baja">Baja</option>
                </select>
              </div>
              <div>
                <label style={lbl}>Proyecto</label>
                <select value={form.projectId} onChange={e=>{const p=projects.find(p=>p.id===e.target.value);setF("projectId",e.target.value);setF("projectName",p?.name||"");}} style={inp}>
                  <option value="">Sin proyecto</option>
                  {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div>
                <label style={lbl}>Trip / Deal</label>
                <select value={form.kickoffId} onChange={e=>{const k=kickoffs.find(k=>k.id===e.target.value);setF("kickoffId",e.target.value);setF("kickoffName",k?(k.guestName||k.tripName||""):"");}} style={inp}>
                  <option value="">Sin trip</option>
                  {kickoffs.map(k=><option key={k.id} value={k.id}>{k.guestName||"—"}{k.tripName?` · ${k.tripName}`:""}</option>)}
                </select>
              </div>
              <div style={{gridColumn:"1/-1"}}>
                <label style={lbl}>Notas</label>
                <textarea value={form.notes} onChange={e=>setF("notes",e.target.value)} rows={2}
                  style={{...inp,resize:"none"}}/>
              </div>
            </div>
            <div style={{display:"flex",gap:8}}>
              <button onClick={saveTask} disabled={saving} className="tt-btn-primary" style={{opacity:saving?.5:1}}>
                {saving?"Guardando…":"Guardar"}
              </button>
              <button onClick={()=>setShowForm(false)} className="tt-btn-ghost">Cancelar</button>
            </div>
          </div>
        )}

        {/* ── New Project Form ── */}
        {showProjectForm && (
          <div className="tt-card" style={{padding:20,display:"flex",flexDirection:"column",gap:14}}>
            <p style={{fontSize:12,fontWeight:600,color:"var(--text-1)",margin:0}}>Nuevo proyecto</p>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
              <div style={{gridColumn:"1/-1"}}>
                <label style={lbl}>Nombre *</label>
                <input value={pForm.name} onChange={e=>setPF("name",e.target.value)} style={inp} placeholder="Ej: Lanzamiento App Mobile"/>
              </div>
              <div style={{gridColumn:"1/-1"}}>
                <label style={lbl}>Descripción</label>
                <textarea value={pForm.description} onChange={e=>setPF("description",e.target.value)} rows={2} style={{...inp,resize:"none"}}/>
              </div>
              <div>
                <label style={lbl}>Área</label>
                <select value={pForm.area} onChange={e=>setPF("area",e.target.value)} style={inp}>
                  <option value="">Sin área</option>
                  {TEAM_AREAS.map(a=><option key={a.key} value={a.key}>{a.label}</option>)}
                </select>
              </div>
              <div>
                <label style={lbl}>Responsable</label>
                <select value={pForm.responsable} onChange={e=>setPF("responsable",e.target.value)} style={inp}>
                  <option value="">Ninguno</option>
                  {TEAM_AREAS.map(a=><optgroup key={a.key} label={a.label}>{a.members.map(m=><option key={m.name} value={m.name}>{m.name}</option>)}</optgroup>)}
                </select>
              </div>
              <div>
                <label style={lbl}>Fecha objetivo</label>
                <input type="date" value={pForm.targetDate} onChange={e=>setPF("targetDate",e.target.value)} style={{...inp,background:"var(--surface)"}}/>
              </div>
              <div>
                <label style={lbl}>Progreso inicial %</label>
                <input type="number" min={0} max={100} value={pForm.progress} onChange={e=>setPF("progress",Number(e.target.value))} style={inp}/>
              </div>
            </div>
            <div style={{display:"flex",gap:8}}>
              <button onClick={saveProject} disabled={saving} className="tt-btn-primary" style={{opacity:saving?.5:1}}>
                {saving?"Guardando…":"Crear proyecto"}
              </button>
              <button onClick={()=>setShowProjectForm(false)} className="tt-btn-ghost">Cancelar</button>
            </div>
          </div>
        )}

        {loading ? (
          <div style={{textAlign:"center",padding:"48px 0",color:"var(--text-3)",fontSize:13}}>Cargando…</div>
        ) : (
          <>
            {/* ══════════ DASHBOARD TAB ══════════ */}
            {activeTab==="dashboard" && (
              <div style={{display:"flex",flexDirection:"column",gap:16}}>
                {/* Area filter chips */}
                <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
                  {[{key:"all",label:"Todas las áreas",color:"#374151"}, ...TEAM_AREAS].map(area=>{
                    const active = filterArea===area.key;
                    return (
                      <button key={area.key} onClick={()=>setFilterArea(area.key)}
                        style={{fontSize:11.5,fontWeight:600,padding:"5px 12px",borderRadius:999,cursor:"pointer",
                          border:active?`1px solid ${area.color}`:"1px solid var(--border)",
                          background:active?area.color:"transparent",
                          color:active?"#fff":"var(--text-2)",transition:"all .12s"}}>
                        {area.label}
                      </button>
                    );
                  })}
                </div>
                {/* Stat cards */}
                <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(130px,1fr))",gap:10}}>
                  {[
                    {label:"Vencidas",   value:allAtrasadas.length,  color:"#DC2626", bg:"#FEF2F2"},
                    {label:"Hoy",        value:allHoy.length,        color:"#D97706", bg:"#FFFBEB"},
                    {label:"Esta semana",value:allSemana.length,     color:"#2563EB", bg:"#EFF6FF"},
                    {label:"Esperando",  value:allBloqueadas.length, color:"#7C3AED", bg:"#F5F3FF"},
                    {label:"Proyectos",  value:projects.length,      color:"#059669", bg:"#ECFDF5"},
                    {label:"Total activas",value:pendingTasks.length,color:"#374151", bg:"#F9FAFB"},
                  ].map(c=>(
                    <div key={c.label} style={{background:c.bg,border:`1px solid ${c.color}22`,borderRadius:"var(--radius-md)",padding:"12px 14px"}}>
                      <p style={{fontSize:24,fontWeight:700,color:c.color,margin:0,lineHeight:1}}>{c.value}</p>
                      <p style={{fontSize:11,color:c.color,margin:"4px 0 0",fontWeight:500,opacity:.8}}>{c.label}</p>
                    </div>
                  ))}
                </div>

                {/* Workload bar */}
                {workload.length > 0 && (
                  <div className="tt-card" style={{padding:"14px 16px"}}>
                    <p style={{fontSize:11,fontWeight:600,color:"var(--text-3)",letterSpacing:".06em",textTransform:"uppercase",margin:"0 0 12px"}}>Carga por persona</p>
                    {workload.slice(0,12).map(w=>(
                      <div key={w.name} style={{display:"flex",alignItems:"center",gap:10,marginBottom:8}}>
                        <span style={{width:22,height:22,borderRadius:"50%",background:w.color,color:"#fff",display:"flex",alignItems:"center",justifyContent:"center",fontSize:8,fontWeight:700,flexShrink:0}}>
                          {taskInitials(w.name)}
                        </span>
                        <span style={{fontSize:11.5,fontWeight:500,color:"var(--text-2)",width:90,flexShrink:0,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{w.name.split(" ")[0]}</span>
                        <div style={{flex:1,height:8,background:"var(--border-soft)",borderRadius:4,overflow:"hidden"}}>
                          <div style={{height:"100%",background:w.color,width:`${Math.min(100,(w.count/Math.max(...workload.map(x=>x.count)))*100)}%`,borderRadius:4,transition:"width .3s"}}/>
                        </div>
                        <span style={{fontSize:12,fontWeight:700,color:w.color,width:22,textAlign:"right",flexShrink:0}}>{w.count}</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Today's team */}
                {Object.keys(todayCounts).length > 0 && (
                  <div className="tt-card" style={{padding:"14px 16px"}}>
                    <p style={{fontSize:11,fontWeight:600,color:"var(--text-3)",letterSpacing:".06em",textTransform:"uppercase",margin:"0 0 10px"}}>Hoy en el equipo</p>
                    <div style={{display:"flex",flexWrap:"wrap",gap:12}}>
                      {TEAM_ALL.filter(m=>todayCounts[m.name]).map(m=>(
                        <div key={m.name} style={{display:"flex",alignItems:"center",gap:7}}>
                          <span style={{width:26,height:26,borderRadius:"50%",background:m.areaColor,color:"#fff",display:"flex",alignItems:"center",justifyContent:"center",fontSize:9,fontWeight:700}}>{taskInitials(m.name)}</span>
                          <span style={{fontSize:12,color:"var(--text-2)",fontWeight:500}}>{m.name.split(" ")[0]}</span>
                          <span style={{fontSize:14,fontWeight:700,color:"#D97706"}}>{todayCounts[m.name]}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Vencidas quick list */}
                {allAtrasadas.length > 0 && (
                  <div>
                    <p style={{fontSize:11,fontWeight:600,color:"#DC2626",letterSpacing:".06em",textTransform:"uppercase",margin:"0 0 8px"}}>Vencidas ({allAtrasadas.length})</p>
                    <div style={{display:"flex",flexDirection:"column",gap:5}}>
                      {allAtrasadas.slice(0,5).map(t=><TTaskCard key={t.id} t={t} onUpdate={updateTask} now={now} tmr={tmr} onEdit={t=>setEditTask(t)}/>)}
                      {allAtrasadas.length>5 && <p style={{fontSize:11,color:"var(--text-3)",textAlign:"center",margin:"4px 0 0"}}>+{allAtrasadas.length-5} más — ver en Todas</p>}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ══════════ PROYECTOS TAB ══════════ */}
            {activeTab==="projects" && (
              <div style={{display:"flex",flexDirection:"column",gap:12}}>
                {projects.length===0 && (
                  <div style={{textAlign:"center",padding:"48px 0",color:"var(--text-3)",fontSize:13}}>
                    No hay proyectos aún. Haz clic en "+ Proyecto" para crear uno.
                  </div>
                )}
                <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(280px,1fr))",gap:12}}>
                  {projects.map(p=>{
                    const areaInfo = TEAM_AREAS.find(a=>a.key===p.area);
                    const done = projectDoneCount(p.id)||0;
                    const total = projectTaskCount(p.id)||0;
                    const pct = total>0 ? Math.round((done/total)*100) : (p.progress||0);
                    return (
                      <div key={p.id} className="tt-card" style={{padding:"16px 18px"}}>
                        <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:8,marginBottom:8}}>
                          <p style={{fontSize:13.5,fontWeight:600,color:"var(--text-1)",margin:0,lineHeight:1.3}}>{p.name}</p>
                          {areaInfo && <span style={{fontSize:10,fontWeight:600,background:areaInfo.color+"18",color:areaInfo.color,padding:"2px 8px",borderRadius:999,whiteSpace:"nowrap"}}>{areaInfo.label}</span>}
                        </div>
                        {p.description && <p style={{fontSize:11.5,color:"var(--text-3)",margin:"0 0 10px",lineHeight:1.4}}>{p.description}</p>}
                        <div style={{marginBottom:8}}>
                          <div style={{display:"flex",justifyContent:"space-between",marginBottom:4}}>
                            <span style={{fontSize:10,color:"var(--text-3)",fontWeight:500}}>{done}/{total} tareas</span>
                            <span style={{fontSize:10,fontWeight:700,color:pct>=100?"#059669":"var(--text-2)"}}>{pct}%</span>
                          </div>
                          <div style={{height:6,background:"var(--border-soft)",borderRadius:3,overflow:"hidden"}}>
                            <div style={{height:"100%",background:pct>=100?"#059669":"#2563EB",width:`${pct}%`,borderRadius:3,transition:"width .3s"}}/>
                          </div>
                        </div>
                        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between"}}>
                          {p.responsable && (
                            <span style={{display:"flex",alignItems:"center",gap:5,fontSize:11,color:"var(--text-3)"}}>
                              <span style={{width:18,height:18,borderRadius:"50%",background:taskAvatarColor(p.responsable),color:"#fff",display:"flex",alignItems:"center",justifyContent:"center",fontSize:7,fontWeight:700}}>{taskInitials(p.responsable)}</span>
                              {p.responsable.split(" ")[0]}
                            </span>
                          )}
                          {p.targetDate && (
                            <span style={{fontSize:10,color:"var(--text-3)"}}>
                              {new Date(p.targetDate).toLocaleDateString("es-CO",{month:"short",day:"numeric"})}
                            </span>
                          )}
                          <input type="range" min={0} max={100} value={pct}
                            onChange={e=>updateProject(p.id,{progress:Number(e.target.value)})}
                            style={{width:60,cursor:"pointer"}} title="Ajustar progreso"/>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* ══════════ TODAS TAB ══════════ */}
            {activeTab==="all" && (
              <div style={{display:"flex",flexDirection:"column",gap:14}}>
                {/* Area tabs */}
                <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
                  {[{key:"all",label:"Todos",color:"#111"}, ...TEAM_AREAS].map(area => {
                    const active = filterArea === area.key;
                    const cnt = area.key==="all" ? pendingTasks.length
                      : area.key==="bodas" ? pendingBodas.length
                      : pendingTasks.filter(t=>t.area===area.key).length;
                    return (
                      <button key={area.key} onClick={()=>{ setFilterArea(area.key); setFilterPerson("all"); setFilterKickoff("all"); }}
                        style={{display:"flex",alignItems:"center",gap:5,fontSize:12,fontWeight:600,
                          padding:"5px 12px",borderRadius:999,cursor:"pointer",transition:"all .12s",
                          border:active?`1px solid ${area.color}`:"1px solid var(--border)",
                          background:active?area.color:"transparent",
                          color:active?"#fff":"var(--text-2)"}}>
                        {area.label}
                        {cnt>0 && <span style={{fontSize:10,fontWeight:700,opacity:.75}}>{cnt}</span>}
                      </button>
                    );
                  })}
                </div>

                {/* Person chips */}
                {filterArea !== "all" && (() => {
                  const area = TEAM_AREAS.find(a=>a.key===filterArea);
                  if (!area) return null;
                  return (
                    <div style={{display:"flex",flexWrap:"wrap",gap:5,marginTop:-4}}>
                      <button onClick={()=>setFilterPerson("all")}
                        style={{fontSize:11.5,fontWeight:500,padding:"4px 10px",borderRadius:999,cursor:"pointer",
                          border:filterPerson==="all"?`1px solid ${area.color}`:"1px solid var(--border)",
                          background:filterPerson==="all"?area.color+"18":"transparent",
                          color:filterPerson==="all"?area.color:"var(--text-3)"}}>Todos</button>
                      {area.members.map(m=>{
                        const active = filterPerson===m.name;
                        const cnt = pendingTasks.filter(t=>t.assignedTo===m.name).length;
                        return (
                          <button key={m.name} onClick={()=>setFilterPerson(m.name)}
                            style={{display:"flex",alignItems:"center",gap:5,fontSize:11.5,fontWeight:500,
                              padding:"4px 10px",borderRadius:999,cursor:"pointer",
                              border:active?`1px solid ${area.color}`:"1px solid var(--border)",
                              background:active?area.color:"transparent",
                              color:active?"#fff":"var(--text-2)"}}>
                            <span style={{width:16,height:16,borderRadius:"50%",background:area.color,color:"#fff",display:"flex",alignItems:"center",justifyContent:"center",fontSize:7,fontWeight:700,flexShrink:0}}>{taskInitials(m.name)}</span>
                            {m.name.split(" ")[0]}
                            {cnt>0 && <span style={{fontSize:10,fontWeight:700,opacity:.7}}>{cnt}</span>}
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}

                <TTaskGroup emoji="🔴" label="Atrasadas" tasks={atrasadas} onUpdate={updateTask} now={now} tmr={tmr} onEdit={t=>setEditTask(t)}/>
                <TTaskGroup emoji="🔥" label="Hoy" tasks={hoy} onUpdate={updateTask} now={now} tmr={tmr} onEdit={t=>setEditTask(t)}/>
                <TTaskGroup emoji="📅" label="Próximas 7 días" tasks={proximas} onUpdate={updateTask} now={now} tmr={tmr} onEdit={t=>setEditTask(t)}/>
                <TTaskGroup emoji="📋" label="Backlog" tasks={visible.filter(t=>{
                  const nm = normStatus(t.status);
                  if(isDone(nm)) return false;
                  if(nm==="backlog"||nm==="pendiente") return !atrasadas.includes(t)&&!hoy.includes(t)&&!proximas.includes(t);
                  return false;
                })} onUpdate={updateTask} now={now} tmr={tmr} onEdit={t=>setEditTask(t)}/>
                <TTaskGroup emoji="⏳" label="Esperando" tasks={allBloqueadas.filter(t=>{
                  if(filterArea==="all") return true;
                  const aMembers = TEAM_AREAS.find(a=>a.key===filterArea)?.members.map(m=>m.name)||[];
                  if(filterPerson!=="all") return t.assignedTo===filterPerson;
                  return aMembers.includes(t.assignedTo);
                })} onUpdate={updateTask} now={now} tmr={tmr} onEdit={t=>setEditTask(t)}/>
                <div>
                  <button onClick={()=>setShowDone(v=>!v)}
                    style={{display:"flex",alignItems:"center",gap:8,fontSize:12,fontWeight:500,color:"var(--text-3)",background:"none",border:"none",cursor:"pointer",padding:"4px 0"}}>
                    <span>{showDone?"▼":"▶"}</span>
                    <span style={{color:"var(--text-2)",fontWeight:600}}>✅ Completadas</span>
                    <span>({terminadas.length})</span>
                  </button>
                  {showDone && (
                    <div style={{marginTop:8,display:"flex",flexDirection:"column",gap:6}}>
                      {terminadas.map(t=><TTaskCard key={t.id} t={t} onUpdate={updateTask} now={now} tmr={tmr} onEdit={t=>setEditTask(t)}/>)}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ══════════ SEMANA TAB ══════════ */}
            {activeTab==="week" && (() => {
              const baseDate = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
              const yr = baseDate.getFullYear();
              const mo = baseDate.getMonth();
              const MES_FULL = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
              const firstDow = new Date(yr, mo, 1).getDay();
              const startOff = firstDow===0 ? 6 : firstDow-1;
              const daysInMo = new Date(yr, mo+1, 0).getDate();
              const pad = n=>String(n).padStart(2,"0");
              const toKey = (y,m,d)=>`${y}-${pad(m+1)}-${pad(d)}`;
              const todayKey = toKey(now.getFullYear(),now.getMonth(),now.getDate());
              const byDay = {};
              dashBase.forEach(t=>{
                if (!t.dueDate) return;
                const k = t.dueDate.slice(0,10);
                (byDay[k]||(byDay[k]=[])).push(t);
              });
              const DOW = ["Lun","Mar","Mié","Jue","Vie","Sáb","Dom"];
              const totalCells = Math.ceil((startOff+daysInMo)/7)*7;
              return (
                <div style={{display:"flex",flexDirection:"column",gap:10}}>
                  {/* Nav */}
                  <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
                    <button onClick={()=>setMonthOffset(v=>v-1)}
                      style={{border:"1px solid var(--border)",borderRadius:"var(--radius-sm)",padding:"5px 13px",background:"var(--surface)",cursor:"pointer",fontSize:14}}>‹</button>
                    <button onClick={()=>setMonthOffset(0)}
                      style={{border:"1px solid var(--border)",borderRadius:"var(--radius-sm)",padding:"5px 10px",background:"var(--surface)",cursor:"pointer",fontSize:12,color:"var(--text-3)"}}>Hoy</button>
                    <button onClick={()=>setMonthOffset(v=>v+1)}
                      style={{border:"1px solid var(--border)",borderRadius:"var(--radius-sm)",padding:"5px 13px",background:"var(--surface)",cursor:"pointer",fontSize:14}}>›</button>
                    <span style={{fontSize:14,fontWeight:700,color:"var(--text-1)"}}>{MES_FULL[mo]} {yr}</span>
                    <div style={{marginLeft:"auto",display:"flex",gap:5,flexWrap:"wrap"}}>
                      {[{key:"all",label:"Todos",color:"#374151"},...TEAM_AREAS].map(a=>{
                        const act=filterArea===a.key;
                        return <button key={a.key} onClick={()=>setFilterArea(a.key)}
                          style={{fontSize:11,fontWeight:600,padding:"3px 9px",borderRadius:999,cursor:"pointer",
                            border:act?`1px solid ${a.color}`:"1px solid var(--border)",
                            background:act?a.color:"transparent",color:act?"#fff":"var(--text-2)"}}>
                          {a.label}
                        </button>;
                      })}
                    </div>
                  </div>
                  {/* DOW header */}
                  <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:3}}>
                    {DOW.map(d=><div key={d} style={{textAlign:"center",fontSize:10,fontWeight:600,color:"var(--text-3)",padding:"3px 0",letterSpacing:".04em"}}>{d}</div>)}
                  </div>
                  {/* Month grid */}
                  <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:3}}>
                    {Array.from({length:totalCells},(_,i)=>{
                      const dn=i-startOff+1;
                      if (dn<1||dn>daysInMo) return <div key={i} style={{minHeight:52}}/>;
                      const key=toKey(yr,mo,dn);
                      const isToday=key===todayKey;
                      const isPast=key<todayKey;
                      const dts=byDay[key]||[];
                      const cnt=dts.length;
                      return (
                        <div key={key}
                          onClick={cnt>0?()=>setDayModal({key,label:`${dn} ${MES_FULL[mo]}`,tasks:dts}):undefined}
                          style={{minHeight:52,borderRadius:"var(--radius-md)",
                            border:isToday?"2px solid #2563EB":"1px solid var(--border)",
                            background:isToday?"#EFF6FF":"var(--surface)",
                            padding:"5px 6px",opacity:isPast?.72:1,
                            cursor:cnt>0?"pointer":"default",position:"relative"}}>
                          <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between"}}>
                            <span style={{fontSize:11,fontWeight:isToday?700:400,color:isToday?"#2563EB":isPast?"var(--text-3)":"var(--text-1)"}}>{dn}</span>
                            {cnt>0&&<span style={{fontSize:9,fontWeight:700,background:isPast?"#EF4444":"#2563EB",color:"#fff",borderRadius:9,padding:"1px 5px",lineHeight:1.6}}>{cnt}</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {/* Sin fecha */}
                  {dashBase.filter(t=>!t.dueDate).length>0&&(
                    <div className="tt-card" style={{padding:"12px 14px"}}>
                      <p style={{fontSize:11,fontWeight:600,color:"var(--text-3)",letterSpacing:".06em",textTransform:"uppercase",margin:"0 0 8px"}}>Sin fecha ({dashBase.filter(t=>!t.dueDate).length})</p>
                      <div style={{display:"flex",flexWrap:"wrap",gap:5}}>
                        {dashBase.filter(t=>!t.dueDate).slice(0,20).map(t=>{
                          const info=teamMemberInfo(t.assignedTo);
                          return (
                            <span key={t.id} style={{display:"inline-flex",alignItems:"center",gap:5,fontSize:11,background:"var(--bg)",border:"1px solid var(--border)",borderRadius:6,padding:"3px 8px"}}>
                              {t.assignedTo&&<span style={{width:13,height:13,borderRadius:"50%",background:info?.areaColor||"#374151",color:"#fff",display:"inline-flex",alignItems:"center",justifyContent:"center",fontSize:6,fontWeight:700}}>{taskInitials(t.assignedTo)}</span>}
                              <span style={{color:"var(--text-2)"}}>{t.taskName}</span>
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* ══════════ MIS TAREAS TAB ══════════ */}
            {activeTab==="mine" && (
              <div style={{display:"flex",flexDirection:"column",gap:14}}>
                {!myName ? (
                  <div style={{textAlign:"center",padding:"48px 0",color:"var(--text-3)",fontSize:13}}>Inicia sesión para ver tus tareas.</div>
                ) : (
                  <>
                    <div style={{display:"flex",alignItems:"center",gap:12,padding:"12px 16px",background:"var(--surface)",border:"1px solid var(--border)",borderRadius:"var(--radius-md)"}}>
                      {(() => {
                        const info = teamMemberInfo(myName);
                        return (
                          <>
                            <span style={{width:36,height:36,borderRadius:"50%",background:info?.areaColor||"#374151",color:"#fff",display:"flex",alignItems:"center",justifyContent:"center",fontSize:13,fontWeight:700,flexShrink:0}}>
                              {taskInitials(myName)}
                            </span>
                            <div>
                              <p style={{fontSize:13,fontWeight:600,color:"var(--text-1)",margin:0}}>{myName}</p>
                              <p style={{fontSize:11,color:"var(--text-3)",margin:"2px 0 0"}}>{info?.areaLabel||""}</p>
                            </div>
                            <div style={{marginLeft:"auto",display:"flex",gap:16}}>
                              {misAtrasadas.length>0 && <div style={{textAlign:"center"}}><p style={{fontSize:18,fontWeight:700,color:"#DC2626",margin:0}}>{misAtrasadas.length}</p><p style={{fontSize:10,color:"#DC2626",margin:0}}>Vencidas</p></div>}
                              {misHoy.length>0 && <div style={{textAlign:"center"}}><p style={{fontSize:18,fontWeight:700,color:"#D97706",margin:0}}>{misHoy.length}</p><p style={{fontSize:10,color:"#D97706",margin:0}}>Hoy</p></div>}
                            </div>
                          </>
                        );
                      })()}
                    </div>
                    {/* Plan para hoy */}
                    {(() => {
                      const misPlan = misTareas.filter(t=>!isDone(t.status)&&todayPlan.has(t.id));
                      return (
                        <div style={{background:"#FEFCE8",border:"1px solid #FDE047",borderRadius:"var(--radius-md)",padding:"12px 14px"}}>
                          <p style={{fontSize:11,fontWeight:600,color:"#92400E",margin:"0 0 8px",letterSpacing:".06em",textTransform:"uppercase"}}>
                            ★ Plan para hoy{misPlan.length>0&&` (${misPlan.length})`}
                          </p>
                          {misPlan.length===0 ? (
                            <p style={{fontSize:12,color:"#A16207",margin:0}}>Toca ☆ en cualquier tarea para armar tu día</p>
                          ) : (
                            <div style={{display:"flex",flexDirection:"column",gap:5}}>
                              {misPlan.map(t=><TTaskCard key={t.id} t={t} onUpdate={updateTask} now={now} tmr={tmr} todayPlan={todayPlan} onTogglePlan={toggleTodayPlan} onEdit={t=>setEditTask(t)}/>)}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                    <TTaskGroup emoji="🔴" label="Vencidas" tasks={misAtrasadas} onUpdate={updateTask} now={now} tmr={tmr} todayPlan={todayPlan} onTogglePlan={toggleTodayPlan} onEdit={t=>setEditTask(t)}/>
                    <TTaskGroup emoji="🔥" label="Hoy" tasks={misHoy} onUpdate={updateTask} now={now} tmr={tmr} todayPlan={todayPlan} onTogglePlan={toggleTodayPlan} onEdit={t=>setEditTask(t)}/>
                    <TTaskGroup emoji="📅" label="Esta semana" tasks={misSemana} onUpdate={updateTask} now={now} tmr={tmr} todayPlan={todayPlan} onTogglePlan={toggleTodayPlan} onEdit={t=>setEditTask(t)}/>
                    <TTaskGroup emoji="🔭" label="Próximas" tasks={misProximas} onUpdate={updateTask} now={now} tmr={tmr} todayPlan={todayPlan} onTogglePlan={toggleTodayPlan} onEdit={t=>setEditTask(t)}/>
                    {misTareas.filter(t=>isDone(t.status)).length > 0 && (
                      <div>
                        <button onClick={()=>setShowDone(v=>!v)}
                          style={{display:"flex",alignItems:"center",gap:8,fontSize:12,fontWeight:500,color:"var(--text-3)",background:"none",border:"none",cursor:"pointer",padding:"4px 0"}}>
                          <span>{showDone?"▼":"▶"}</span>
                          <span style={{color:"var(--text-2)",fontWeight:600}}>✅ Completadas</span>
                          <span>({misTareas.filter(t=>isDone(t.status)).length})</span>
                        </button>
                        {showDone && (
                          <div style={{marginTop:8,display:"flex",flexDirection:"column",gap:6}}>
                            {misTareas.filter(t=>isDone(t.status)).map(t=><TTaskCard key={t.id} t={t} onUpdate={updateTask} now={now} tmr={tmr} onEdit={t=>setEditTask(t)}/>)}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
    {/* Day modal */}
    {dayModal&&(
      <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,.45)",zIndex:9999,display:"flex",alignItems:"flex-end",justifyContent:"center"}}
        onClick={()=>setDayModal(null)}>
        <div style={{background:"var(--surface)",borderRadius:"16px 16px 0 0",width:"100%",maxWidth:520,padding:"16px 16px 28px",maxHeight:"75vh",overflowY:"auto",boxShadow:"0 -4px 24px rgba(0,0,0,.15)"}}
          onClick={e=>e.stopPropagation()}>
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:14}}>
            <span style={{fontSize:15,fontWeight:700,color:"var(--text-1)"}}>📅 {dayModal.label} · {dayModal.tasks.length} tareas</span>
            <button onClick={()=>setDayModal(null)} style={{background:"none",border:"none",cursor:"pointer",fontSize:20,color:"var(--text-3)",lineHeight:1,padding:0}}>✕</button>
          </div>
          <div style={{display:"flex",flexDirection:"column",gap:6}}>
            {dayModal.tasks.map(t=><TTaskCard key={t.id} t={t} onUpdate={updateTask} now={now} tmr={tmr} onEdit={t=>{setDayModal(null);setEditTask(t);}}/>)}
          </div>
        </div>
      </div>
    )}
    {/* Task edit modal */}
    {editTask&&(
      <TTaskEditModal task={editTask} onClose={()=>setEditTask(null)}
        onSave={async(updates)=>{ await updateTask(editTask.id,updates); setEditTask(null); }}/>
    )}
    </div>
  );
}

function TTaskEditModal({ task, onClose, onSave }) {
  const [f, setF] = React.useState({
    taskName:   task.taskName   || "",
    description:task.description|| "",
    assignedTo: task.assignedTo || "",
    dueDate:    task.dueDate    ? task.dueDate.slice(0,10) : "",
    status:     normStatus(task.status),
    priority:   task.priority   || "media",
    notes:      task.notes      || "",
    fase:       task.fase       || "",
  });
  const [saving, setSaving] = React.useState(false);
  const up = (k,v) => setF(p=>({...p,[k]:v}));
  const handle = async e => {
    e.preventDefault();
    setSaving(true);
    try { await onSave(f); } finally { setSaving(false); }
  };
  const row = (label, children) => (
    <div style={{display:"flex",flexDirection:"column",gap:4}}>
      <label style={{fontSize:11,fontWeight:600,color:"var(--text-3)",textTransform:"uppercase",letterSpacing:".04em"}}>{label}</label>
      {children}
    </div>
  );
  const inp = {style:{fontSize:13,padding:"7px 10px",border:"1px solid var(--border)",borderRadius:"var(--radius-sm)",background:"var(--surface)",color:"var(--text-1)",width:"100%",boxSizing:"border-box"}};
  return (
    <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,.5)",zIndex:10000,display:"flex",alignItems:"center",justifyContent:"center",padding:16}}
      onClick={onClose}>
      <div style={{background:"var(--surface)",borderRadius:12,width:"100%",maxWidth:440,maxHeight:"90vh",overflowY:"auto",boxShadow:"0 8px 32px rgba(0,0,0,.2)"}}
        onClick={e=>e.stopPropagation()}>
        <div style={{padding:"16px 18px 0",display:"flex",alignItems:"center",justifyContent:"space-between"}}>
          <span style={{fontSize:14,fontWeight:700,color:"var(--text-1)"}}>Editar tarea</span>
          <button onClick={onClose} style={{background:"none",border:"none",cursor:"pointer",fontSize:18,color:"var(--text-3)",lineHeight:1}}>✕</button>
        </div>
        <form onSubmit={handle} style={{padding:18,display:"flex",flexDirection:"column",gap:14}}>
          {row("Nombre", <input {...inp} value={f.taskName} onChange={e=>up("taskName",e.target.value)} required/>)}
          {row("Descripción", <textarea {...inp} value={f.description} onChange={e=>up("description",e.target.value)} rows={2} style={{...inp.style,resize:"vertical"}}/>)}
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14}}>
            {row("Asignado a", <input {...inp} value={f.assignedTo} onChange={e=>up("assignedTo",e.target.value)} placeholder="Nombre"/>)}
            {row("Fecha límite", <input {...inp} type="date" value={f.dueDate} onChange={e=>up("dueDate",e.target.value)}/>)}
          </div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14}}>
            {row("Estado", (
              <select {...inp} value={f.status} onChange={e=>up("status",e.target.value)}>
                {TASK_STATUSES.map(s=><option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            ))}
            {row("Prioridad", (
              <select {...inp} value={f.priority} onChange={e=>up("priority",e.target.value)}>
                {["urgente","alta","media","baja"].map(p=><option key={p} value={p}>{p.charAt(0).toUpperCase()+p.slice(1)}</option>)}
              </select>
            ))}
          </div>
          {task.fase && row("Fase", <input {...inp} value={f.fase} onChange={e=>up("fase",e.target.value)}/>)}
          {row("Notas", <textarea {...inp} value={f.notes} onChange={e=>up("notes",e.target.value)} rows={2} style={{...inp.style,resize:"vertical"}}/>)}
          <div style={{display:"flex",gap:10,marginTop:4}}>
            <button type="button" onClick={onClose}
              style={{flex:1,padding:"9px",fontSize:13,border:"1px solid var(--border)",borderRadius:"var(--radius-sm)",background:"var(--surface)",color:"var(--text-2)",cursor:"pointer",fontWeight:500}}>
              Cancelar
            </button>
            <button type="submit" disabled={saving}
              style={{flex:1,padding:"9px",fontSize:13,border:"none",borderRadius:"var(--radius-sm)",background:"#1d4ed8",color:"#fff",cursor:saving?"not-allowed":"pointer",fontWeight:600,opacity:saving?.7:1}}>
              {saving?"Guardando…":"Guardar"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function TTaskGroup({ emoji, label, tasks, onUpdate, now, tmr, todayPlan, onTogglePlan, onEdit }) {
  const [open, setOpen] = useState(true);
  if (tasks.length === 0) return null;
  return (
    <div>
      <button onClick={()=>setOpen(v=>!v)}
        style={{display:"flex",alignItems:"center",gap:8,padding:"4px 0",background:"none",border:"none",cursor:"pointer",width:"100%",textAlign:"left",marginBottom:open?8:0}}>
        <span style={{fontSize:13,fontWeight:600,color:"var(--text-1)"}}>{emoji} {label}</span>
        <span style={{fontSize:11,fontWeight:600,color:"var(--text-3)",background:"var(--border-soft)",borderRadius:3,padding:"1px 7px"}}>{tasks.length}</span>
        <span style={{fontSize:10,color:"var(--text-3)",marginLeft:"auto"}}>{open?"▲":"▼"}</span>
      </button>
      {open && (
        <div style={{display:"flex",flexDirection:"column",gap:6}}>
          {tasks.map(t=><TTaskCard key={t.id} t={t} onUpdate={onUpdate} now={now} tmr={tmr} todayPlan={todayPlan} onTogglePlan={onTogglePlan} onEdit={onEdit}/>)}
        </div>
      )}
    </div>
  );
}

function TTaskCard({ t, onUpdate, now, tmr, todayPlan, onTogglePlan, onEdit }) {
  const sm    = statusMeta(t.status);
  const due   = t.dueDate ? new Date(t.dueDate) : null;
  const late  = due && due < now && !isDone(t.status);
  const today = due && due >= now && due < tmr;
  const dl    = due ? Math.round((due - now)/86400000) : null;
  const done  = isDone(t.status);
  const inPlan = todayPlan?.has(t.id);
  const prioColor = t.priority==="urgente"?"#DC2626":t.priority==="alta"?"#F97316":t.priority==="baja"?"#9CA3AF":"#D97706";
  const info  = teamMemberInfo(t.assignedTo);
  return (
    <div className="tt-card" onClick={()=>onEdit&&onEdit(t)}
      style={{padding:"11px 14px",display:"flex",alignItems:"flex-start",gap:10,border:late?"1px solid #FCA5A5":undefined,opacity:done?.55:1,cursor:onEdit?"pointer":undefined}}>
      <div style={{width:7,height:7,borderRadius:"50%",background:prioColor,flexShrink:0,marginTop:6}}/>
      <div style={{flex:1,minWidth:0}}>
        <p style={{fontSize:13,fontWeight:500,color:"var(--text-1)",textDecoration:done?"line-through":"none",margin:0,lineHeight:1.4}}>{t.taskName}</p>
        {t.description && <p style={{fontSize:11,color:"var(--text-3)",margin:"2px 0 0",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{t.description}</p>}
        {(t.projectName||t.kickoffName||t.notes) && !t.description && (
          <p style={{fontSize:11,color:"var(--text-3)",margin:"2px 0 0",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
            {[t.projectName&&`📁 ${t.projectName}`,t.kickoffName,t.notes].filter(Boolean).join(" · ")}
          </p>
        )}
        <div style={{display:"flex",alignItems:"center",gap:8,marginTop:6,flexWrap:"wrap"}}>
          {t.assignedTo && (
            <span style={{display:"flex",alignItems:"center",gap:4}}>
              <span style={{width:17,height:17,borderRadius:"50%",background:info?.areaColor||"#374151",color:"#fff",display:"flex",alignItems:"center",justifyContent:"center",fontSize:7,fontWeight:700}}>{taskInitials(t.assignedTo)}</span>
              <span style={{fontSize:11,color:"var(--text-3)"}}>{t.assignedTo.split(" ")[0]}</span>
            </span>
          )}
          {due && !done && (
            <span style={{fontSize:11,color:late?"#EF4444":today?"#D97706":"var(--text-3)"}}>
              {late ? `Venció hace ${Math.abs(dl)}d` : dl===0 ? "Hoy" : due.toLocaleDateString("es-CO",{month:"short",day:"numeric"})}
            </span>
          )}
          <span style={{fontSize:10,fontWeight:600,color:sm.color,background:sm.bg,padding:"1px 7px",borderRadius:999}}>{sm.label}</span>
        </div>
      </div>
      {onTogglePlan && !done && (
        <button onClick={e=>{e.stopPropagation();onTogglePlan(t.id);}}
          title={inPlan?"Quitar del plan":"Agregar al plan de hoy"}
          style={{background:"none",border:"none",cursor:"pointer",fontSize:16,color:inPlan?"#F59E0B":"var(--text-3)",flexShrink:0,padding:"0 2px",lineHeight:1,transition:"color .12s"}}>
          {inPlan?"★":"☆"}
        </button>
      )}
      <select value={normStatus(t.status)} onChange={e=>onUpdate(t.id,{status:e.target.value})} onClick={e=>e.stopPropagation()}
        style={{fontSize:11,border:"1px solid var(--border)",borderRadius:"var(--radius-sm)",padding:"4px 6px",background:sm.bg,color:sm.color,fontWeight:600,cursor:"pointer",flexShrink:0}}>
        {TASK_STATUSES.map(s=><option key={s.value} value={s.value}>{s.label}</option>)}
      </select>
    </div>
  );
}

/* ============================================================
   DRINKS CATALOG — client-facing drink selection page
   ============================================================ */

function DrinkCategoryList({ items, catLabel, itemName, fmtCOP, fxRate, patchItem }) {
  const [open, setOpen] = React.useState({});
  const toggle = (id) => setOpen(p => ({ ...p, [id]: !p[id] }));
  return (
    <div className="space-y-2">
      {items.map((cat, ci) => {
        const catQty = cat.items.reduce((s, it) => s + (Number(it.qty) || 0), 0);
        const isOpen = open[cat.id] ?? false;
        return (
          <div key={cat.id} className="bg-white border border-neutral-200 rounded-2xl overflow-hidden">
            <button
              type="button"
              onClick={() => toggle(cat.id)}
              className="w-full flex items-center justify-between px-4 py-3 bg-neutral-50 hover:bg-neutral-100 transition"
            >
              <span className="text-sm font-semibold text-neutral-800">{catLabel(cat)}</span>
              <div className="flex items-center gap-2">
                {catQty > 0 && (
                  <span className="bg-neutral-900 text-white text-xs font-bold rounded-full px-2 py-0.5">
                    {catQty}
                  </span>
                )}
                <span className="text-neutral-400 text-sm">{isOpen ? "▲" : "▼"}</span>
              </div>
            </button>
            {isOpen && (
              <div className="divide-y divide-neutral-100">
                {cat.items.map((it, ii) => (
                  <div key={it.name||ii} className="flex items-center gap-3 px-4 py-2.5">
                    <div className="w-10 h-10 rounded-lg flex-shrink-0 overflow-hidden relative bg-neutral-100 flex items-center justify-center">
                      {it.img ? (
                        <img src={it.img} alt={itemName(it)} className="w-full h-full object-contain absolute inset-0"
                          onError={e=>{e.target.style.display="none";}}/>
                      ) : null}
                      <span className="text-2xl leading-none select-none">{it.emoji||"🍾"}</span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-neutral-800 leading-snug">{itemName(it)}</p>
                      {it.priceCOP > 0 && (
                        <p className="text-xs text-neutral-400 mt-0.5">
                          COP {fmtCOP(it.priceCOP)} · ≈ USD {(it.priceCOP/fxRate).toFixed(2)}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button type="button" onClick={()=>patchItem(ci,ii,{qty:String(Math.max(0,Number(it.qty||0)-1)||"")})}
                        className="w-7 h-7 rounded-full border border-neutral-300 text-neutral-600 flex items-center justify-center text-sm hover:bg-neutral-100">−</button>
                      <span className="w-8 text-center text-sm font-medium text-neutral-900">{it.qty||0}</span>
                      <button type="button" onClick={()=>patchItem(ci,ii,{qty:String(Number(it.qty||0)+1)})}
                        className="w-7 h-7 rounded-full border border-neutral-300 text-neutral-600 flex items-center justify-center text-sm hover:bg-neutral-100">+</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function DrinkSummaryBox({ houseItems, boatItems, catLabel, itemName, houseCOP, houseUSD, boatCOP, boatUSD, totalCOP, totalUSD, fmtCOP, fmtUSD, houseLabel, boatLabel, totalLabel }) {
  const renderItems = (its, label, cop, usd) => {
    const selected = its.flatMap(cat =>
      cat.items.filter(it => Number(it.qty) > 0).map(it => ({ ...it, cat: catLabel(cat) }))
    );
    if (!selected.length) return null;
    return (
      <div>
        <p className="text-xs text-neutral-400 font-semibold uppercase tracking-wider mb-2">{label}</p>
        <div className="flex flex-wrap gap-1.5 mb-2">
          {selected.map((it, i) => (
            <span key={i} className="bg-white/10 text-white text-xs px-2.5 py-1 rounded-full">
              {itemName(it)} <strong>x {Number(it.qty)}</strong>
            </span>
          ))}
        </div>
        {cop > 0 && (
          <p className="text-xs text-neutral-400">COP {fmtCOP(cop)} <span className="text-neutral-500">≈ USD {fmtUSD(usd)}</span></p>
        )}
      </div>
    );
  };
  const houseSection = renderItems(houseItems, houseLabel, houseCOP, houseUSD);
  const boatSection  = renderItems(boatItems,  boatLabel,  boatCOP,  boatUSD);
  return (
    <div className="bg-neutral-900 text-white rounded-2xl px-5 py-4 space-y-3">
      <p className="text-xs text-neutral-400 uppercase tracking-wider font-semibold">{totalLabel}</p>
      {houseSection}
      {houseSection && boatSection && <div className="border-t border-white/10" />}
      {boatSection}
      {houseCOP > 0 && boatCOP > 0 && (
        <div className="flex justify-between font-semibold pt-1 border-t border-white/10 text-sm">
          <span>Total</span>
          <span>COP {fmtCOP(totalCOP)} <span className="text-neutral-400 text-xs">≈ USD {fmtUSD(totalUSD)}</span></span>
        </div>
      )}
    </div>
  );
}

function DrinksCatalog() {
  const params         = new URLSearchParams(window.location.search);
  const kickoffId      = params.get("kickoffId")    || "";
  const [lang, setLang]= React.useState(params.get("lang") === "es" ? "es" : "en"); // default: English
  const prefillName    = params.get("guestName")    || "";
  const prefillArrival = params.get("arrivalDate")  || "";
  const prefillDepart  = params.get("departureDate")|| "";

  const T = lang === "en" ? {
    brand:"Two Travel", heading:"🍹 Drink List",
    instr1:"Please use this resource as a way to order and also budget what you would like for both your house and boat. Select the quantity of each drink you would like to have.",
    instr2:"Note: USD prices are approximate and may vary based on the exchange rate on the day the purchase is made.",
    houseTab:"🏠 House", boatTab:"⛵ Boat",
    houseLabel:"House Order", boatLabel:"Boat Order",
    namePlaceholder:"Your name (optional)",
    notePlaceholder:"Anything else? Specific brands, allergies, preferences…",
    totalLabel:"Estimated total", rateLabel:"Exchange rate",
    sendBtn:"✅ Submit order to concierge", sending:"Sending…",
    editBtn:"✏️ Edit order",
    successIcon:"🥂", successTitle:"Got it!", successBody:"Your drink order has been sent to your concierge. We'll have everything ready for you.", successNote:"You can come back anytime to make changes.",
  } : {
    brand:"Two Travel", heading:"🍹 Lista de Bebidas",
    instr1:"Por favor usa este recurso para ordenar y presupuestar lo que quieres para tu casa y el bote. Selecciona la cantidad de cada bebida que deseas tener.",
    instr2:"Nota: Los precios en USD son aproximados y pueden variar según la tasa de cambio del día de la compra.",
    houseTab:"🏠 Casa", boatTab:"⛵ Bote",
    houseLabel:"Pedido Casa", boatLabel:"Pedido Bote",
    namePlaceholder:"Tu nombre (opcional)",
    notePlaceholder:"¿Algo más? Marcas específicas, alergias, preferencias…",
    totalLabel:"Total estimado", rateLabel:"Tasa de cambio",
    sendBtn:"✅ Enviar pedido al concierge", sending:"Enviando…",
    editBtn:"✏️ Editar pedido",
    successIcon:"🥂", successTitle:"¡Listo!", successBody:"Tu pedido de bebidas fue enviado a tu concierge. Tendremos todo listo para ti.", successNote:"Puedes volver cuando quieras para hacer cambios.",
  };

  const itemName = (it) => (lang === "en" && it.name_en) ? it.name_en : it.name;
  const catLabel = (cat) => (lang === "en" && cat.label_en) ? cat.label_en : cat.label;

  const GAS_URL = import.meta.env.VITE_GAS_URL;
  const mkItems = (cats) => (cats || DRINK_CATEGORIES_DEFAULT).map(cat => ({ ...cat, items: cat.items.map(it => ({ ...it })) }));
  const mergeWithSaved = (current, savedCats) => {
    if (!savedCats) return current;
    const qtyMap = {};
    savedCats.forEach(cat => cat.items?.forEach(it => { if (it.qty) qtyMap[it.name] = it.qty; }));
    return current.map(cat => ({ ...cat, items: cat.items.map(it => ({ ...it, qty: qtyMap[it.name] ?? it.qty ?? 0 })) }));
  };
  const savedDrinkOrderRef = React.useRef(null);
  const [houseItems, setHouseItems] = React.useState(() => mkItems());
  const [boatItems,  setBoatItems]  = React.useState(() => mkItems());
  const [activeTab,  setActiveTab]  = React.useState("house");
  const [extra,      setExtra]      = React.useState("");
  const [sent,       setSent]       = React.useState(false);
  const [sending,    setSending]    = React.useState(false);
  const [guestName,  setGuestName]  = React.useState(prefillName);
  const [fxRate,     setFxRate]     = React.useState(3013);
  const [prevOrderAt,setPrevOrderAt]= React.useState(""); // ISO date of last submission
  const [loading,    setLoading]    = React.useState(!!kickoffId);
  const [kickoffArrival,    setKickoffArrival]    = React.useState("");
  const [kickoffDepart,     setKickoffDepart]     = React.useState("");
  const [coverPhotoId,      setCoverPhotoId]      = React.useState("");
  const [kickoffConcierge,  setKickoffConcierge]  = React.useState("");

  // Fetch live exchange rate + menu overrides
  React.useEffect(() => {
    fetch("https://open.er-api.com/v6/latest/USD")
      .then(r => r.json())
      .then(d => { const cop = d?.rates?.COP; if (cop > 500) setFxRate(Math.round(cop)); })
      .catch(() => {});
    fetch(`${GAS_URL}?action=getMenuConfig`)
      .then(r => r.json()).then(d => {
        if (d?.ok && d.data && Object.keys(d.data).length) {
          const cats = applyMenuOverrides(DRINK_CATEGORIES_DEFAULT, d.data, "drink");
          const saved = savedDrinkOrderRef.current;
          setHouseItems(mergeWithSaved(mkItems(cats), saved?.house));
          setBoatItems(mergeWithSaved(mkItems(cats), saved?.boat));
        }
      }).catch(() => {});
  }, []);

  React.useEffect(() => {
    if (!kickoffId) { setLoading(false); return; }
    getKickoffByIdFromSheet(kickoffId)
      .then(k => {
        if (!k) return;
        if (k.arrivalDate)   setKickoffArrival(k.arrivalDate);
        if (k.departureDate) setKickoffDepart(k.departureDate);
        if (!prefillName) setGuestName(k.tripName || k.guestName || "");
        if (k.drinkOrderJson) {
          try {
            const saved = JSON.parse(k.drinkOrderJson);
            savedDrinkOrderRef.current = saved;
            if (saved.house) setHouseItems(prev => mergeWithSaved(prev, saved.house));
            if (saved.boat)  setBoatItems(prev => mergeWithSaved(prev, saved.boat));
            if (saved.extra) setExtra(saved.extra);
          } catch {}
        }
        if (k.drinkOrderAt) setPrevOrderAt(k.drinkOrderAt);
        if (k.coverPhotoId) setCoverPhotoId(k.coverPhotoId);
        const cn = k.concierge || k.assignedConciergeName || "";
        if (cn) setKickoffConcierge(cn);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [kickoffId]);

  const items    = activeTab === "house" ? houseItems : boatItems;
  const setItems = activeTab === "house" ? setHouseItems : setBoatItems;

  const patchItem = (catIdx, itemIdx, patch) =>
    setItems(prev => prev.map((cat, ci) =>
      ci !== catIdx ? cat : {
        ...cat,
        items: cat.items.map((it, ii) => ii !== itemIdx ? it : { ...it, ...patch }),
      }
    ));

  const calcTotals = (its) => {
    const flat = its.flatMap(c => c.items);
    const cop  = flat.reduce((s, it) => s + (it.priceCOP || 0) * (Number(it.qty) || 0), 0);
    return { cop, usd: cop / fxRate };
  };
  const { cop: houseCOP, usd: houseUSD } = calcTotals(houseItems);
  const { cop: boatCOP,  usd: boatUSD  } = calcTotals(boatItems);
  const totalCOP = houseCOP + boatCOP;
  const totalUSD = houseUSD + boatUSD;

  const fmtCOP = n => Math.round(n).toLocaleString("es-CO");
  const fmtUSD = n => n.toFixed(2);

  const hasSelection = [...houseItems, ...boatItems].flatMap(c => c.items).some(it => Number(it.qty) > 0);

  const buildSummaryText = (its, label) => {
    const lines = [];
    its.forEach(cat => {
      const sel = cat.items.filter(it => Number(it.qty) > 0);
      if (!sel.length) return;
      lines.push(`*${catLabel(cat)}*`);
      sel.forEach(it => {
        const cop = it.priceCOP > 0 ? ` · COP ${fmtCOP(it.priceCOP * Number(it.qty))}` : "";
        lines.push(`  • ${itemName(it)} *x ${it.qty}*${cop}`);
      });
    });
    if (!lines.length) return "";
    const { cop, usd } = calcTotals(its);
    if (cop > 0) lines.push(`💰 *${label} total: COP ${fmtCOP(cop)} (~USD ${fmtUSD(usd)})*`);
    return `*${label}*\n${lines.join("\n")}`;
  };

  const isUpdate = !!prevOrderAt;

  const handleSend = async () => {
    if (!hasSelection) return;
    setSending(true);
    const houseText = buildSummaryText(houseItems, "🏠 House");
    const boatText  = buildSummaryText(boatItems,  "⛵ Boat");
    const parts = [houseText, boatText].filter(Boolean);
    if (extra) parts.push(`📝 ${extra}`);
    if (totalCOP > 0) parts.push(`\n💰 *Total: COP ${fmtCOP(totalCOP)} (~USD ${fmtUSD(totalUSD)})*`);
    const action = isUpdate ? "✏️ *UPDATED*" : "🆕 *NEW*";
    const slackText = `🍹 ${action} Drink Order ${guestName ? `(${guestName})` : ""} · kickoff: ${kickoffId}\n\n${parts.join("\n\n")}`;
    const drinkOrder = slackText;
    const drinkOrderJson = JSON.stringify({ house: houseItems, boat: boatItems, extra });
    const now = new Date().toISOString();
    try {
      await fetch(GAS_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "sendSlackMessage", payload: { text: slackText, channelId: import.meta.env.VITE_SLACK_ORDERS_CHANNEL_ID || import.meta.env.VITE_SLACK_CHANNEL_ID || "C0BB4EPSAP4", slackToken: import.meta.env.VITE_SLACK_BOT_TOKEN || "" } }),
      });
      if (kickoffId) {
        updateKickoffInSheet(kickoffId, { drinkOrder, drinkOrderAt: now, drinkOrderJson }).catch(() => {});
      }
      setPrevOrderAt(now);
      setSent(true);
    } catch { setSent(true); }
    setSending(false);
  };

  if (loading) return (
    <div className="min-h-screen flex items-center justify-center" style={{background:"#1a1814"}}>
      <p className="text-neutral-400 text-sm">Loading…</p>
    </div>
  );

  if (sent) return (
    <div className="min-h-screen flex flex-col items-center justify-center text-center px-6 gap-4" style={{background:"#1a1814"}}>
      <div className="text-5xl">{T.successIcon}</div>
      <h1 className="text-2xl font-semibold text-white">{T.successTitle}</h1>
      <p className="text-neutral-400 text-sm max-w-xs">{T.successBody}</p>
      <p className="text-neutral-500 text-xs max-w-xs">{T.successNote}</p>
      <button
        onClick={() => setSent(false)}
        className="mt-4 px-6 py-2.5 rounded-xl bg-white/10 text-white text-sm hover:bg-white/20"
      >{T.editBtn}</button>
    </div>
  );

  return (
    <div className="min-h-screen pb-28" style={{background:"#f7f4ef"}}>
      {/* Header */}
      <div className="text-white" style={{background:"#1a1814"}}>
        <div style={{height:3,background:"linear-gradient(90deg,#9a7d52,#c9a96e,#9a7d52)"}}/>
        {/* Cover photo hero */}
        <div style={{position:"relative",height:200,overflow:"hidden"}}>
          <img
            src={coverPhotoId ? `https://lh3.googleusercontent.com/d/${coverPhotoId}` : "https://images.unsplash.com/photo-1551024601-bec78aea704b?w=800&q=80&fit=crop"}
            alt=""
            style={{width:"100%",height:"100%",objectFit:"cover",opacity:.55}}
            onError={e=>e.target.style.display="none"}/>
          <div style={{position:"absolute",inset:0,background:"linear-gradient(to top,rgba(0,0,0,.7) 0%,transparent 60%)",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"flex-end",paddingBottom:24,gap:6}}>
            <img src="/logo.png" alt="Two Travel" style={{height:18,filter:"brightness(0) invert(1)",opacity:.85}}/>
            <h1 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:26,fontWeight:500,color:"#f7f4ef",margin:0,textAlign:"center"}}>
              {lang==="en" ? "Drink List" : "Lista de Bebidas"}
            </h1>
          </div>
        </div>
        <div style={{padding:"20px 24px 20px",textAlign:"center"}}>
          {kickoffConcierge && (
            <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:8,marginBottom:10}}>
              <div style={{width:26,height:26,borderRadius:"50%",background:"rgba(255,255,255,.15)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:10,color:"rgba(255,255,255,.8)",fontWeight:600,flexShrink:0}}>
                {kickoffConcierge.split(" ").map(w=>w[0]).slice(0,2).join("").toUpperCase()}
              </div>
              <span style={{fontSize:12,color:"rgba(255,255,255,.65)"}}>{kickoffConcierge}</span>
            </div>
          )}
          {guestName && <p style={{fontSize:12,color:"#9a7d52",letterSpacing:".06em",margin:"0 0 12px"}}>{guestName}</p>}
          <div style={{display:"flex",gap:8,justifyContent:"center",flexWrap:"wrap"}}>
            <button onClick={() => setLang(l => l === "en" ? "es" : "en")} style={{
              padding:"4px 14px",fontSize:11,background:"rgba(255,255,255,.08)",color:"rgba(255,255,255,.7)",
              border:"1px solid rgba(255,255,255,.15)",borderRadius:6,cursor:"pointer",
            }}>{lang === "en" ? "ES" : "EN"}</button>
          </div>
        </div>
      </div>

      {/* How it works — white card below dark header */}
      <div style={{background:"#fdf8f2",borderBottom:"1px solid #e5ddd3",padding:"14px 20px"}}>
        <div style={{maxWidth:560,margin:"0 auto",display:"flex",gap:10,alignItems:"flex-start"}}>
          <span style={{fontSize:18,flexShrink:0}}>🍹</span>
          <div>
            <p style={{fontSize:12,fontWeight:600,color:"#1a1814",marginBottom:3}}>
              {lang==="en" ? "How it works" : "Cómo funciona"}
            </p>
            <p style={{fontSize:11,color:"#7a7570",lineHeight:1.6,margin:0}}>{T.instr1}</p>
            <p style={{fontSize:10,color:"#9a918a",lineHeight:1.5,margin:"4px 0 0",fontStyle:"italic"}}>{T.instr2}</p>
          </div>
        </div>
        {fxRate > 500 && (
          <div style={{maxWidth:560,margin:"6px auto 0",display:"flex",justifyContent:"flex-end"}}>
            <span style={{fontSize:10,color:"#9ca3af",background:"#f3f4f6",borderRadius:9999,padding:"3px 12px"}}>
              {T.rateLabel}: 1 USD = COP {fxRate.toLocaleString("es-CO")}
            </span>
          </div>
        )}
      </div>

      <div className="max-w-xl mx-auto px-4 pt-4 space-y-4">

        {/* Stay dates banner */}
        {(() => { const da = kickoffArrival || prefillArrival; const dd = kickoffDepart || prefillDepart; return (da || dd) && (
          <div className="bg-white border border-neutral-200 rounded-2xl px-5 py-4 flex items-center gap-4">
            {da && (
              <div className="flex-1 text-center">
                <p className="text-[10px] text-neutral-400 uppercase tracking-widest mb-0.5">{lang==="en"?"Check-in":"Llegada"}</p>
                <p className="text-sm font-semibold text-neutral-900">
                  {new Date(da+"T12:00:00").toLocaleDateString(lang==="en"?"en-US":"es-CO",{weekday:"short",month:"short",day:"numeric"})}
                </p>
              </div>
            )}
            {da && dd && <div className="text-neutral-300 text-xl">→</div>}
            {dd && (
              <div className="flex-1 text-center">
                <p className="text-[10px] text-neutral-400 uppercase tracking-widest mb-0.5">{lang==="en"?"Check-out":"Salida"}</p>
                <p className="text-sm font-semibold text-neutral-900">
                  {new Date(dd+"T12:00:00").toLocaleDateString(lang==="en"?"en-US":"es-CO",{weekday:"short",month:"short",day:"numeric"})}
                </p>
              </div>
            )}
            {da && dd && (() => {
              const n = Math.round((new Date(dd)-new Date(da))/86400000);
              return n>0?<div className="text-center border-l pl-4"><p className="text-lg font-bold text-neutral-900">{n}</p><p className="text-[10px] text-neutral-400">{lang==="en"?"nights":"noches"}</p></div>:null;
            })()}
          </div>
        ); })()}

        {/* House / Boat tabs */}
        <div className="flex gap-2">
          {["house","boat"].map(tab => (
            <button key={tab} type="button"
              onClick={() => setActiveTab(tab)}
              className={`flex-1 py-2.5 rounded-xl text-sm font-semibold transition ${activeTab===tab?"text-white":"bg-white border border-neutral-200 text-neutral-600 hover:border-neutral-400"}`}
              style={activeTab===tab ? {background:"#1a1814"} : {}}
            >
              {tab==="house" ? T.houseTab : T.boatTab}
              {tab==="house" && houseCOP>0 && <span className="ml-2 text-xs opacity-70">COP {fmtCOP(houseCOP)}</span>}
              {tab==="boat"  && boatCOP >0 && <span className="ml-2 text-xs opacity-70">COP {fmtCOP(boatCOP)}</span>}
            </button>
          ))}
        </div>

        {/* Drink categories — collapsible */}
        <DrinkCategoryList
          items={items} catLabel={catLabel} itemName={itemName}
          fmtCOP={fmtCOP} fxRate={fxRate} patchItem={patchItem}
        />

        {/* Order summary cuadrito */}
        {hasSelection && (
          <DrinkSummaryBox
            houseItems={houseItems} boatItems={boatItems}
            catLabel={catLabel} itemName={itemName}
            houseCOP={houseCOP} houseUSD={houseUSD}
            boatCOP={boatCOP}   boatUSD={boatUSD}
            totalCOP={totalCOP} totalUSD={totalUSD}
            fmtCOP={fmtCOP} fmtUSD={fmtUSD}
            houseLabel={T.houseLabel} boatLabel={T.boatLabel}
            totalLabel={T.totalLabel}
          />
        )}

        {/* Notes */}
        <textarea value={extra} onChange={e=>setExtra(e.target.value)}
          placeholder={T.notePlaceholder} rows={3}
          className="w-full border rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900/10 resize-none"/>
      </div>

      {/* Fixed footer */}
      <div className="fixed bottom-0 left-0 right-0 bg-white border-t px-4 py-3 flex justify-center">
        <button type="button" onClick={handleSend} disabled={sending||!hasSelection}
          className="w-full max-w-xl py-3 rounded-xl text-white font-semibold text-sm disabled:opacity-40"
          style={{background:"#1a1814"}}>
          {sending ? T.sending : isUpdate ? (lang==="en" ? "✅ Update my order" : "✅ Actualizar pedido") : T.sendBtn}
        </button>
      </div>
    </div>
  );
}

/* ================================================================
   WELCOME CATALOG PAGE
   Shown when someone opens ?mode=catalog without a kickoffId.
   Collects basic client info, creates a kickoff, then redirects.
================================================================ */
const CITY_OPTIONS = [
  { code: "CTG",  label: "🇨🇴 Cartagena" },
  { code: "MDE",  label: "🇨🇴 Medellín" },
  { code: "CDMX", label: "🇲🇽 Ciudad de México" },
  { code: "TUL",  label: "🇲🇽 Tulum" },
  { code: "CAB",  label: "🇲🇽 Los Cabos" },
];

function WelcomeCatalogPage({ mode }) {
  const [name,            setName]            = useState("");
  const [city,            setCity]            = useState("");
  const [customCityInput, setCustomCityInput] = useState("");
  const [contact,         setContact]         = useState("");
  const [saving,          setSaving]          = useState(false);
  const [error,           setError]           = useState("");

  // Detect language: ?lang=en/es, or browser language
  const urlLang = new URLSearchParams(window.location.search).get("lang") || "";
  const browserLang = navigator.language || "";
  const isEn = urlLang === "en" || (!urlLang && !browserLang.startsWith("es"));
  const wt = {
    title:       isEn ? "Welcome 👋"                                           : "Bienvenido 👋",
    subtitle:    isEn ? "Tell us who you are and where you're going, and we'll show you a personalized catalog." : "Dinos quién eres y a dónde vas, y te mostramos el catálogo personalizado.",
    nameLabel:   isEn ? "Your name *"                                          : "Tu nombre *",
    namePh:      isEn ? "E.g. John Smith"                                      : "Ej: María García",
    destLabel:   isEn ? "Destination *"                                        : "Destino *",
    destPh:      isEn ? "Select your city…"                                    : "Selecciona tu ciudad…",
    waLabel:     isEn ? "WhatsApp (optional)"                                  : "WhatsApp (opcional)",
    btnReady:    isEn ? "See my catalog →"                                     : "Ver mi catálogo →",
    btnSaving:   isEn ? "Creating your catalog…"                               : "Creando tu catálogo…",
    errName:     isEn ? "Please enter your name."                              : "Por favor ingresa tu nombre.",
    errCity:     isEn ? "Please select your destination."                      : "Por favor selecciona tu destino.",
    errSave:     isEn ? "Error saving. Please try again."                      : "Error al guardar. Intenta de nuevo.",
    errCreate:   isEn ? "Could not create the client"                          : "No se pudo crear el cliente",
  };

  const handleStart = async (e) => {
    e.preventDefault();
    if (!name.trim())  { setError(wt.errName); return; }
    if (!city)         { setError(wt.errCity); return; }
    setError("");
    setSaving(true);
    try {
      const result = await saveKickoffToSheet({
        guestName:    name.trim(),
        city,
        guestContact: contact.trim(),
        status:       "catalog",
        createdAt:    new Date().toISOString(),
      });
      if (!result?.id) throw new Error(wt.errCreate);
      const url = new URL(window.location.href);
      url.searchParams.set("kickoffId", result.id);
      url.searchParams.set("mode", "catalog");
      window.location.href = url.toString();
    } catch (err) {
      setError(wt.errSave);
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-neutral-950 flex flex-col items-center justify-center px-4 py-12">
      {/* Card */}
      <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-8">
        <h1 className="text-xl font-bold text-neutral-900 mb-1">{wt.title}</h1>
        <p className="text-sm text-neutral-500 mb-6">{wt.subtitle}</p>

        <form onSubmit={handleStart} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-neutral-600 mb-1 uppercase tracking-wide">
              {wt.nameLabel}
            </label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder={wt.namePh}
              className="w-full border border-neutral-300 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-600 mb-1 uppercase tracking-wide">
              {wt.destLabel}
            </label>
            <div className="flex flex-wrap gap-2 mb-2">
              {CITY_OPTIONS.map(c => (
                <button key={c.code} type="button"
                  onClick={() => { setCity(v => v === c.code ? "" : c.code); setCustomCityInput(""); }}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                    city === c.code
                      ? "bg-neutral-900 text-white border-neutral-900"
                      : "bg-white text-neutral-600 border-neutral-300 hover:border-neutral-500"
                  }`}>
                  {c.label}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={customCityInput}
              onChange={e => {
                const val = e.target.value.toUpperCase();
                setCustomCityInput(val);
                setCity(val || "");
              }}
              onFocus={() => { if (CITY_OPTIONS.some(c => c.code === city)) { setCity(""); } }}
              placeholder={isEn ? "Other city… (e.g. BOG, Bogotá)" : "Otra ciudad… (ej: BOG, Bogotá)"}
              className="w-full border border-dashed border-neutral-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-neutral-400 text-neutral-500 placeholder:text-neutral-300"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-600 mb-1 uppercase tracking-wide">
              {wt.waLabel}
            </label>
            <input
              type="tel"
              value={contact}
              onChange={e => setContact(e.target.value)}
              placeholder="+57 300 000 0000"
              className="w-full border border-neutral-300 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900"
            />
          </div>

          {error && (
            <p className="text-xs text-red-500 font-medium">{error}</p>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full bg-neutral-900 text-white rounded-lg py-3 text-sm font-semibold hover:bg-neutral-800 disabled:opacity-50 transition-colors"
          >
            {saving ? wt.btnSaving : wt.btnReady}
          </button>
        </form>

        <p className="text-center text-[10px] text-neutral-400 mt-5">
          Two Travel · twotravelvip.com
        </p>
      </div>
    </div>
  );
}

/* ================================================================
   GROCERY CATALOG
   ?mode=groceries&kickoffId=...&lang=en|es
================================================================ */
function GroceryCatalog() {
  const GAS_URL    = import.meta.env.VITE_GAS_URL;
  const params     = new URLSearchParams(window.location.search);
  const kickoffId  = params.get("kickoffId") || "";
  const [lang, setLang] = React.useState(params.get("lang") === "es" ? "es" : "en");
  const prefillName= params.get("guestName") || "";

  const [GROCERY_CATEGORIES, setGROCERY_CATEGORIES] = React.useState(GROCERY_CATEGORIES_DEFAULT);

  const mkChecks = (cats) => {
    const m = {};
    (cats || GROCERY_CATEGORIES_DEFAULT).forEach(cat => cat.items.forEach(item => { m[item.name] = false; }));
    return m;
  };
  const [checked,   setChecked]   = React.useState(() => mkChecks());
  const [others,    setOthers]    = React.useState("");
  const [sent,      setSent]      = React.useState(false);
  const [sending,   setSending]   = React.useState(false);
  const [prevAt,           setPrevAt]           = React.useState("");
  const [loading,          setLoading]          = React.useState(true);
  const [guestName,        setGuestName]        = React.useState(prefillName);
  const [coverPhotoId,     setCoverPhotoId]     = React.useState("");
  const [kickoffConcierge, setKickoffConcierge] = React.useState("");

  // Load menu overrides + existing order in parallel
  React.useEffect(() => {
    const fetchOverrides = fetch(`${GAS_URL}?action=getMenuConfig`)
      .then(r => r.json()).then(d => d.ok ? d.data : {}).catch(() => ({}));
    const fetchKickoff = kickoffId
      ? getKickoffByIdFromSheet(kickoffId).catch(() => null)
      : Promise.resolve(null);

    Promise.all([fetchOverrides, fetchKickoff]).then(([overrides, k]) => {
      const cats = applyMenuOverrides(GROCERY_CATEGORIES_DEFAULT, overrides, "grocery");
      setGROCERY_CATEGORIES(cats);
      if (k) {
        if (!prefillName) setGuestName(k.tripName || k.guestName || "");
        if (k.groceryOrderJson) {
          try {
            const saved = JSON.parse(k.groceryOrderJson);
            if (saved.checked) setChecked(prev => ({...prev, ...saved.checked}));
            if (saved.others)  setOthers(saved.others);
          } catch {}
        }
        if (k.groceryOrderAt) setPrevAt(k.groceryOrderAt);
        if (k.coverPhotoId) setCoverPhotoId(k.coverPhotoId);
        const cn = k.concierge || k.assignedConciergeName || "";
        if (cn) setKickoffConcierge(cn);
      }
    }).finally(() => setLoading(false));
  }, [kickoffId]);

  const toggle = (itemName) => setChecked(prev => ({...prev, [itemName]: !prev[itemName]}));
  const hasSelection = Object.values(checked).some(Boolean) || !!others.trim();
  const isUpdate = !!prevAt;

  const handleSend = async () => {
    if (!hasSelection) return;
    setSending(true);
    const lines = [];
    GROCERY_CATEGORIES.forEach(cat => {
      const sel = cat.items.filter(i => checked[i.name]);
      if (!sel.length) return;
      lines.push(`*${cat.label}*`);
      sel.forEach(i => lines.push(`  ✓ ${i.name}`));
    });
    if (others.trim()) lines.push(`\n📝 Others: ${others}`);
    const action = isUpdate ? "✏️ *UPDATED*" : "🆕 *NEW*";
    const slackText = `🛒 ${action} Grocery List ${guestName ? `(${guestName})` : ""} · kickoff: ${kickoffId}\n\n${lines.join("\n")}`;
    const groceryOrder = slackText;
    const groceryOrderJson = JSON.stringify({ checked, others });
    const now = new Date().toISOString();
    try {
      await fetch(GAS_URL, {
        method:"POST", headers:{"Content-Type":"text/plain;charset=utf-8"},
        body: JSON.stringify({ action:"sendSlackMessage", payload:{ text:slackText, channelId:import.meta.env.VITE_SLACK_ORDERS_CHANNEL_ID||import.meta.env.VITE_SLACK_CHANNEL_ID||"C0BB4EPSAP4", slackToken:import.meta.env.VITE_SLACK_BOT_TOKEN||"" }}),
      });
      if (kickoffId) {
        updateKickoffInSheet(kickoffId, { groceryOrder, groceryOrderAt: now, groceryOrderJson }).catch(()=>{});
      }
      setPrevAt(now);
      setSent(true);
    } catch { setSent(true); }
    setSending(false);
  };

  if (loading) return (
    <div className="min-h-screen flex items-center justify-center" style={{background:"#1a1814"}}>
      <p className="text-neutral-400 text-sm">Loading…</p>
    </div>
  );

  if (sent) return (
    <div className="min-h-screen flex flex-col items-center justify-center text-center px-6 gap-4" style={{background:"#1a1814"}}>
      <div className="text-5xl">🛒</div>
      <h1 className="text-2xl font-semibold text-white">{lang==="en" ? "Got it!" : "¡Listo!"}</h1>
      <p className="text-neutral-400 text-sm max-w-xs">{lang==="en" ? "Your grocery list has been sent to your concierge. We'll have everything ready for you." : "Tu lista de mercado fue enviada al concierge. Tendremos todo listo para ti."}</p>
      <p className="text-neutral-500 text-xs">{lang==="en" ? "You can come back anytime to make changes." : "Puedes volver cuando quieras para hacer cambios."}</p>
      <button onClick={()=>setSent(false)} className="mt-4 px-6 py-2.5 rounded-xl bg-white/10 text-white text-sm hover:bg-white/20">
        {lang==="en" ? "✏️ Edit list" : "✏️ Editar lista"}
      </button>
    </div>
  );

  return (
    <div className="min-h-screen pb-28" style={{background:"#f7f4ef"}}>
      {/* Header */}
      <div className="text-white" style={{background:"#1a1814"}}>
        <div style={{height:3,background:"linear-gradient(90deg,#9a7d52,#c9a96e,#9a7d52)"}}/>
        {/* Cover photo hero */}
        <div style={{position:"relative",height:200,overflow:"hidden"}}>
          <img
            src={coverPhotoId ? `https://lh3.googleusercontent.com/d/${coverPhotoId}` : "https://images.unsplash.com/photo-1542838132-92c53300491e?w=800&q=80&fit=crop"}
            alt=""
            style={{width:"100%",height:"100%",objectFit:"cover",opacity:.55}}
            onError={e=>e.target.style.display="none"}/>
          <div style={{position:"absolute",inset:0,background:"linear-gradient(to top,rgba(0,0,0,.7) 0%,transparent 60%)",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"flex-end",paddingBottom:24,gap:6}}>
            <img src="/logo.png" alt="Two Travel" style={{height:18,filter:"brightness(0) invert(1)",opacity:.85}}/>
            <h1 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:26,fontWeight:500,color:"#f7f4ef",margin:0,textAlign:"center"}}>
              {lang==="en" ? "Grocery List" : "Lista de Mercado"}
            </h1>
          </div>
        </div>
        <div style={{padding:"20px 24px 20px",textAlign:"center"}}>
          {kickoffConcierge && (
            <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:8,marginBottom:10}}>
              <div style={{width:26,height:26,borderRadius:"50%",background:"rgba(255,255,255,.15)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:10,color:"rgba(255,255,255,.8)",fontWeight:600,flexShrink:0}}>
                {kickoffConcierge.split(" ").map(w=>w[0]).slice(0,2).join("").toUpperCase()}
              </div>
              <span style={{fontSize:12,color:"rgba(255,255,255,.65)"}}>{kickoffConcierge}</span>
            </div>
          )}
          {guestName && <p style={{fontSize:12,color:"#9a7d52",letterSpacing:".06em",margin:"0 0 12px"}}>{guestName}</p>}
          <div style={{display:"flex",gap:8,justifyContent:"center",flexWrap:"wrap"}}>
            <button onClick={() => setLang(l => l === "en" ? "es" : "en")} style={{
              padding:"4px 14px",fontSize:11,background:"rgba(255,255,255,.08)",color:"rgba(255,255,255,.7)",
              border:"1px solid rgba(255,255,255,.15)",borderRadius:6,cursor:"pointer",
            }}>{lang === "en" ? "ES" : "EN"}</button>
          </div>
        </div>
      </div>

      {/* How it works */}
      <div style={{background:"#fdf8f2",borderBottom:"1px solid #e5ddd3",padding:"14px 20px"}}>
        <div style={{maxWidth:560,margin:"0 auto",display:"flex",gap:10,alignItems:"flex-start"}}>
          <span style={{fontSize:18,flexShrink:0}}>🛒</span>
          <div>
            <p style={{fontSize:12,fontWeight:600,color:"#1a1814",marginBottom:3}}>
              {lang==="en" ? "How it works" : "Cómo funciona"}
            </p>
            <p style={{fontSize:11,color:"#7a7570",lineHeight:1.6,margin:0}}>
              {lang==="en"
                ? "Check the items you'd like us to have ready at the villa. Your concierge will take care of the rest."
                : "Marca los productos que quieres que tengamos listos en la villa. Tu concierge se encarga del resto."}
            </p>
          </div>
        </div>
      </div>

      <div className="max-w-xl mx-auto px-4 pt-4 space-y-4">

        {/* Categories */}
        {GROCERY_CATEGORIES.map(cat => (
          <div key={cat.id} className="bg-white border border-neutral-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 bg-neutral-50 border-b">
              <p className="text-sm font-semibold text-neutral-800">{lang==="es" ? (cat.label_es||cat.label) : cat.label}</p>
            </div>
            <div className="divide-y divide-neutral-100">
              {cat.items.map(item => {
                const isChecked = !!checked[item.name];
                const displayName = lang==="es" ? (item.name_es||item.name) : item.name;
                return (
                  <label key={item.name} className={`flex items-center gap-3 px-4 py-3 cursor-pointer transition-colors ${isChecked ? "" : "hover:bg-neutral-50"}`}
                    style={isChecked ? {background:"#f0fdf4"} : {}}>
                    {/* Emoji icon */}
                    <div className="w-10 h-10 rounded-xl flex-shrink-0 overflow-hidden relative bg-amber-50 flex items-center justify-center" style={{border:"1px solid #f3e8d8"}}>
                      <span className="text-2xl leading-none select-none">{item.emoji||"🛒"}</span>
                      {item.img ? (
                        <img src={item.img} alt={displayName}
                          className="w-full h-full object-cover absolute inset-0 rounded-xl"
                          onError={e=>{e.target.style.display="none";}}/>
                      ) : null}
                    </div>
                    {/* Checkbox */}
                    <input type="checkbox" className="sr-only" checked={isChecked} onChange={()=>toggle(item.name)}/>
                    <span className={`flex-1 text-sm ${isChecked ? "text-green-800 font-medium" : "text-neutral-700"}`}>{displayName}</span>
                    {/* Check indicator */}
                    <div className={`w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 transition-colors ${isChecked ? "bg-green-600" : "border-2 border-neutral-200"}`}>
                      {isChecked && <span className="text-white text-xs font-bold">✓</span>}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        ))}

        {/* Others */}
        <div className="bg-white border border-neutral-200 rounded-2xl p-4">
          <p className="text-sm font-semibold text-neutral-800 mb-2">📝 {lang==="en" ? "Others / Special requests" : "Otros / Peticiones especiales"}</p>
          <textarea value={others} onChange={e=>setOthers(e.target.value)}
            placeholder={lang==="en" ? "Anything else? Specific brands, dietary needs…" : "¿Algo más? Marcas específicas, restricciones…"}
            rows={3} className="w-full border rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900/10 resize-none"/>
        </div>
      </div>

      {/* Fixed footer */}
      <div className="fixed bottom-0 left-0 right-0 bg-white border-t px-4 py-3 flex justify-center">
        <button type="button" onClick={handleSend} disabled={sending||!hasSelection}
          className="w-full max-w-xl py-3 rounded-xl text-white font-semibold text-sm disabled:opacity-40"
          style={{background:"#1a1814"}}>
          {sending ? (lang==="en"?"Sending…":"Enviando…") : isUpdate ? (lang==="en"?"✅ Update grocery list":"✅ Actualizar lista") : (lang==="en"?"✅ Send list to concierge":"✅ Enviar lista al concierge")}
        </button>
      </div>
    </div>
  );
}

// ─── BREAKFAST DATA ──────────────────────────────────────────────────────────
const BREAKFAST_TIERS = ["1-5","6-10","11-20"];
const BREAKFAST_MENUS = [
  { id:"traditional", label:"Traditional Menu", label_es:"Menú Típico",
    fullPrice:[197000,316000,422000],
    sections:[
      { label:"Main Dishes", label_es:"Platos Principales", items:[
        { name:"Arepa de Huevo",   name_es:"Arepa de Huevo",   desc:"Traditional fried arepa filled with egg.",                         desc_es:"Arepa tradicional rellena de huevo y frita.",          prices:[24000,60000,72000] },
        { name:"Arepa de Queso",   name_es:"Arepa de Queso",   desc:"Soft arepa stuffed with melted costeño cheese.",                   desc_es:"Arepa suave rellena de queso costeño derretido.",     prices:[40000,52000,80000] },
        { name:"Pericos Eggs",     name_es:"Huevos Pericos",   desc:"Scrambled eggs with tomato and onion.",                            desc_es:"Huevos revueltos con tomate y cebolla.",               prices:[24000,40000,40000] },
        { name:"Empanadas",        name_es:"Empanadas",         desc:"Fried empanadas: chicken, cheese, meat or ham with pineapple.",   desc_es:"Empanadas fritas de queso, pollo, carne o jamón.",    prices:[40000,40000,40000] },
        { name:"Cheese Fingers",   name_es:"Deditos de queso",  desc:"Fried dough sticks filled with cheese.",                          desc_es:"Palitos de masa fritos rellenos de queso.",            prices:[40000,40000,40000] },
        { name:"Fried Plantain",   name_es:"Patacones",         desc:"Traditional fried plantain chips.",                               desc_es:"Tradicionales chips de plátano frito.",                prices:[12000,12000,20000] },
      ]},
      { label:"Side Dishes", label_es:"Acompañamientos", items:[
        { name:"Costeño Sour Cream",        name_es:"Suero Costeño",            desc:"Refreshing sour cream made from buttermilk.",        desc_es:"Crema agria hecha a base de suero de leche.",                       prices:[12000,12000,24000] },
        { name:"Hogao",                     name_es:"Hogao",                    desc:"Homemade tomato and sautéed onion sauce.",           desc_es:"Salsa de tomate y cebolla salteada.",                               prices:[28000,28000,36000] },
        { name:"Seasonal Exotic Fruits",    name_es:"Frutas Exóticas de Temporada", desc:"Pitaya, mangosteen, granadilla, borojo…",       desc_es:"Pitaya, mangostino, granadilla, borojo…",                          prices:[80000,80000,140000] },
        { name:"Sausage and Chorizo",       name_es:"Salchicha y Chorizo",      desc:"",                                                  desc_es:"",                                                                  prices:[36000,52000,104000] },
        { name:"Costeño Cheese",            name_es:"Queso Costeño",            desc:"",                                                  desc_es:"",                                                                  prices:[16000,16000,28000] },
        { name:"Pan de Bono",               name_es:"Pan de Bono",              desc:"Colombian cheese bread (per unit).",                 desc_es:"Pan colombiano de queso, por unidad.",                              prices:[5000,5000,5000], unitLabel:"x U" },
      ]},
      { label:"Drinks", label_es:"Bebidas", items:[
        { name:"Coffee",                        name_es:"Café",                           desc:"Black or with milk.",              desc_es:"Negro o con leche.",              prices:[44000,44000,44000] },
        { name:"Natural Juice (local fruits)",  name_es:"Jugo Natural de Frutas Locales", desc:"Lulo, passion fruit or corozo.",   desc_es:"Lulo, maracuyá o corozo.",        prices:[40000,40000,40000] },
      ]},
    ]
  },
  { id:"american", label:"American Menu", label_es:"Menú Americano",
    fullPrice:[215000,337500,445000],
    sections:[
      { label:"Main Dishes", label_es:"Platos Principales", items:[
        { name:"Scrambled Eggs",              name_es:"Huevos Revueltos",          desc:"Ideal to combine with proteins.",                                      desc_es:"Ideales para combinar con proteínas.",                  prices:[14000,28000,28000] },
        { name:"Classic Pancakes",            name_es:"Hotcakes Clásicos",         desc:"Served with maple syrup and butter.",                                  desc_es:"Con sirope de maple y mantequilla.",                    prices:[24000,48000,72000] },
        { name:"Fruit Bowl with Greek Yogurt",name_es:"Bowl de Frutas con Yogurt", desc:"Fresh tropical fruit bowl, with optional greek yogurt and honey.",     desc_es:"Frutas tropicales, con yogur griego y miel opcional.",  prices:[100000,140000,200000] },
      ]},
      { label:"Proteins", label_es:"Proteínas", items:[
        { name:"Bacon",               name_es:"Tocino",              desc:"", desc_es:"", prices:[24000,44000,88000] },
        { name:"Sausages",            name_es:"Salchichas",          desc:"", desc_es:"", prices:[12000,32000,64000] },
        { name:"Chorizo",             name_es:"Chorizo",             desc:"", desc_es:"", prices:[24000,28000,56000] },
        { name:"Pork or Turkey Ham",  name_es:"Jamón de Cerdo o Pavo", desc:"", desc_es:"", prices:[16000,32000,64000] },
      ]},
      { label:"Side Dishes", label_es:"Acompañamientos", items:[
        { name:"Greek Yogurt",        name_es:"Yogur Griego",        desc:"Natural or flavored.",             desc_es:"Natural o de sabores.",         prices:[28000,56000,96000] },
        { name:"Granola & Nuts",      name_es:"Granola",             desc:"",                                desc_es:"",                              prices:[32000,32000,64000] },
        { name:"Bread",               name_es:"Pan",                 desc:"White and wholemeal.",             desc_es:"Blanco e integral.",            prices:[12000,12000,24000] },
        { name:"Spread Station",      name_es:"Estación de Untables",desc:"Butter, jam and cream cheese.",   desc_es:"Mantequilla, mermelada y queso crema.", prices:[40000,40000,68000] },
        { name:"Fresh Seasonal Fruits",name_es:"Frutas Frescas de Temporada", desc:"Banana, papaya, mango, watermelon, kiwi…", desc_es:"Banano, papaya, mango, sandía, kiwi…", prices:[52000,52000,100000] },
      ]},
      { label:"Drinks", label_es:"Bebidas", items:[
        { name:"American Coffee",     name_es:"Café Americano",      desc:"", desc_es:"", prices:[44000,44000,44000] },
        { name:"Fresh Orange Juice",  name_es:"Jugo de Naranja",     desc:"", desc_es:"", prices:[32000,32000,40000] },
        { name:"Milk",                name_es:"Leche",               desc:"Whole or lactose-free.", desc_es:"Entera o deslactosada.", prices:[24000,24000,80000] },
        { name:"Almond Milk",         name_es:"Leche de Almendras",  desc:"", desc_es:"", prices:[40000,40000,80000] },
      ]},
    ]
  },
  { id:"healthy", label:"Healthy, Vegan & Vegetarian", label_es:"Menú Saludable, Vegano y Vegetariano",
    fullPrice:[400000,550000,870000],
    sections:[
      { label:"Dishes", label_es:"Platos", items:[
        { name:"Whole Wheat Toast with Avocado",          name_es:"Tostadas Integrales con Aguacate",       desc:"Sliced whole wheat bread topped with avocado.",                         desc_es:"Pan integral cubierto con aguacate.",                     prices:[34000,50000,76000] },
        { name:"Grilled Arepa with Guacamole",            name_es:"Arepa Asada con Guacamole",              desc:"Soft arepa served with fresh guacamole.",                               desc_es:"Arepa suave con guacamole fresco.",                        prices:[50000,61000,94000] },
        { name:"Egg White Omelette with Vegetables",      name_es:"Omelette de Claras con Vegetales",       desc:"Egg whites cooked with a sauté of fresh vegetables.",                   desc_es:"Claras con salteado de vegetales frescos.",               prices:[36000,50000,80000] },
        { name:"Falafel with Tortilla",                   name_es:"Falafel con Tortilla",                   desc:"Spiced croquettes served with a soft tortilla.",                         desc_es:"Croquetas especiadas con tortilla suave.",                prices:[65000,120000,180000] },
        { name:"Oat & Banana Pancakes",                   name_es:"Pancakes de Avena y Banana",             desc:"Soft pancakes made with oats and ripe banana.",                         desc_es:"Panqueques de avena y banana madura.",                    prices:[42000,50000,59000] },
        { name:"Fruit Smoothie Bowl",                     name_es:"Smoothie Bowl de Fruta",                 desc:"A creamy bowl of fresh tropical fruits.",                               desc_es:"Tazón cremoso de frutas frescas tropicales.",             prices:[89000,108500,240000] },
        { name:"Granola with Nuts & Almond Milk",         name_es:"Granola con Frutos Secos y Leche de Almendra", desc:"Crunchy granola, nuts, and seeds with almond milk.",            desc_es:"Granola crujiente, frutos secos y semillas con leche de almendra.", prices:[61000,122000,160000] },
        { name:"Chickpea Salad with Cucumber & Herbs",    name_es:"Ensalada de Garbanzos con Pepino y Hierbas", desc:"Chickpeas combined with cucumber and fresh herbs.",              desc_es:"Garbanzos con pepino y hierbas frescas.",                 prices:[25000,35000,50000] },
        { name:"Protein Bars",    name_es:"Barras de Proteína",  desc:"", desc_es:"", prices:[12000,12000,12000], unitLabel:"x 1U" },
        { name:"Granola Bars",    name_es:"Barras de Granola",   desc:"", desc_es:"", prices:[15000,15000,15000], unitLabel:"x 6U" },
      ]},
    ]
  },
];

function CheckinForm() {
  const GAS_URL = import.meta.env.VITE_GAS_URL;
  const params    = new URLSearchParams(window.location.search);
  const kickoffId = params.get("kickoffId") || "";
  const [lang, setLang] = React.useState(params.get("lang") === "es" ? "es" : "en");
  const en = lang === "en";

  const [kickoff, setKickoff] = React.useState(null);
  const [loading, setLoading] = React.useState(!!kickoffId);
  const [sending, setSending] = React.useState(false);
  const [done,    setDone]    = React.useState(false);
  const [error,   setError]   = React.useState("");

  const empty = () => ({
    firstName: "", lastName: "", email: "", phone: "",
    idType: "Passport", idNumber: "", dob: "", nationality: "", gender: "",
    arrivalDate: "", arrivalFlight: "", arrivalTime: "",
    domesticDate: "", domesticFlight: "", domesticTime: "",
    departureDate: "", departureFlight: "", departureTime: "",
    foodRestrictions: "", allergies: "", occasion: "", photoPermission: "",
    isGroupContact: "",
  });
  const [form, setForm] = React.useState(empty());

  React.useEffect(() => {
    if (!kickoffId) { setLoading(false); return; }
    getKickoffByIdFromSheet(kickoffId)
      .then(k => { if (k) setKickoff(k); })
      .catch(() => {}).finally(() => setLoading(false));
  }, [kickoffId]);

  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));
  const setCheck = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.checked ? "yes" : "no" }));

  const submit = async () => {
    if (!form.firstName.trim()) { setError(en ? "First name is required." : "El nombre es requerido."); return; }
    if (!form.lastName.trim())  { setError(en ? "Last name is required."  : "El apellido es requerido."); return; }
    if (!form.idNumber.trim())  { setError(en ? "ID number is required."  : "El número de ID es requerido."); return; }
    if (!form.foodRestrictions.trim()) { setError(en ? "Food restrictions are required (write 'None' if you have none)." : "Las restricciones alimentarias son requeridas (escribe 'Ninguna' si no tienes)."); return; }
    if (!form.allergies.trim())        { setError(en ? "Allergies field is required (write 'None' if you have none)." : "El campo de alergias es requerido (escribe 'Ninguna' si no tienes)."); return; }
    if (!form.arrivalFlight.trim())    { setError(en ? "Arrival flight number is required." : "El número de vuelo de llegada es requerido."); return; }
    if (!form.arrivalDate)             { setError(en ? "Arrival date is required." : "La fecha de llegada es requerida."); return; }
    if (!form.arrivalTime)             { setError(en ? "Arrival time is required." : "La hora de llegada es requerida."); return; }
    if (!form.departureFlight.trim())  { setError(en ? "Departure flight number is required." : "El número de vuelo de salida es requerido."); return; }
    if (!form.departureDate)           { setError(en ? "Departure date is required." : "La fecha de salida es requerida."); return; }
    if (!form.departureTime)           { setError(en ? "Departure time is required." : "La hora de salida es requerida."); return; }
    setSending(true); setError("");
    try {
      const res = await fetch(GAS_URL, {
        method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "saveCheckinResponse", payload: { kickoffId, response: { ...form, submittedAt: new Date().toISOString() } } }),
      });
      const data = await res.json();
      if (data.ok) {
        setDone(true);
        // Write passport + diet back to kickoff row so dashboard columns populate
        if (kickoffId) {
          const passportParts = [
            form.idType && form.idNumber ? `${form.idType}: ${form.idNumber}` : "",
            form.dob        ? `DOB: ${form.dob}` : "",
            form.nationality ? `Nat: ${form.nationality}` : "",
          ].filter(Boolean);
          const passportInfo = [
            form.firstName || form.lastName ? `${form.firstName} ${form.lastName}`.trim() : "",
            ...passportParts,
          ].filter(Boolean).join(" · ");
          const updates = {};
          // Accumulate passport info across all pax submissions (append, don't overwrite)
          const personName = `${form.firstName} ${form.lastName}`.trim();
          const thisDiet = [form.foodRestrictions, form.allergies].filter(Boolean).join(" / ");
          const thisPassport = [personName, ...passportParts].filter(Boolean).join(" · ");

          // Fetch fresh kickoff to avoid stale state overwriting prior pax submissions
          let freshKickoff = null;
          try {
            freshKickoff = await getKickoffByIdFromSheet(kickoffId);
          } catch {}
          const latestKickoff = freshKickoff || kickoff;

          const existingPassport = (latestKickoff?.passportInfo || "").trim();
          // Replace this person's entry if already present, else append
          const passportLines = existingPassport ? existingPassport.split("\n") : [];
          const personLineIdx = passportLines.findIndex(l => l.startsWith(personName + " ·") || l.startsWith(personName + ":") || l === personName);
          if (thisPassport) {
            if (personLineIdx >= 0) passportLines[personLineIdx] = thisPassport;
            else passportLines.push(thisPassport);
            updates.passportInfo = passportLines.filter(Boolean).join("\n");
          }

          if (form.foodRestrictions) updates.foodRestrictions = form.foodRestrictions;
          if (form.allergies)        updates.allergies        = form.allergies;

          // Accumulate diet info: "Name: restriction / Name2: restriction2"
          const existingDiet = (latestKickoff?.dietInfo || "").trim();
          const dietParts = existingDiet ? existingDiet.split(" / ") : [];
          const personDietPrefix = `${personName}: `;
          const personDietIdx = dietParts.findIndex(p => p.startsWith(personDietPrefix) || p === thisDiet);
          const thisDietEntry = thisDiet ? `${personName}: ${thisDiet}` : "";
          if (thisDietEntry) {
            if (personDietIdx >= 0) dietParts[personDietIdx] = thisDietEntry;
            else dietParts.push(thisDietEntry);
            updates.dietInfo = dietParts.filter(Boolean).join(" / ");
          }

          // Write flight times into arrivals/departures JSON so itinerary picks them up
          const fmtTime12 = t => {
            if (!t) return "";
            const [h, m] = t.split(":").map(Number);
            if (isNaN(h)) return t;
            const ampm = h >= 12 ? "PM" : "AM";
            return `${h % 12 || 12}:${String(m).padStart(2,"0")} ${ampm}`;
          };
          if (form.arrivalFlight || form.arrivalTime) {
            let arr = [];
            try { arr = JSON.parse(latestKickoff?.arrivals || "[]"); } catch {}
            const idx = arr.findIndex(f => f.flightNumber === form.arrivalFlight);
            const entry = { flightNumber: form.arrivalFlight, date: form.arrivalDate, time: fmtTime12(form.arrivalTime), name: personName };
            if (idx >= 0) arr[idx] = { ...arr[idx], ...entry };
            else arr.push(entry);
            updates.arrivals = JSON.stringify(arr);
          }
          if (form.departureFlight || form.departureTime) {
            let dep = [];
            try { dep = JSON.parse(latestKickoff?.departures || "[]"); } catch {}
            const idx = dep.findIndex(f => f.flightNumber === form.departureFlight);
            const entry = { flightNumber: form.departureFlight, date: form.departureDate, time: fmtTime12(form.departureTime), name: personName };
            if (idx >= 0) dep[idx] = { ...dep[idx], ...entry };
            else dep.push(entry);
            updates.departures = JSON.stringify(dep);
          }
          // Append this response to checkInResponses so the dashboard counter updates
          const thisResponse = { ...form, submittedAt: new Date().toISOString() };
          let existingResps = [];
          try { existingResps = JSON.parse(latestKickoff?.checkInResponses || "[]"); } catch {}
          const existingIdx = existingResps.findIndex(r => r.firstName === form.firstName && r.lastName === form.lastName);
          if (existingIdx >= 0) existingResps[existingIdx] = thisResponse;
          else existingResps.push(thisResponse);
          updates.checkInResponses = JSON.stringify(existingResps);

          if (Object.keys(updates).length) {
            // Write to Supabase so dashboard reads the updated counter + passport/diet info
            updateKickoffInSheet(kickoffId, updates).catch(() => {});
            // Also write to GAS/Sheets as backup
            fetch(GAS_URL, {
              method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
              body: JSON.stringify({ action: "updateKickoff", id: kickoffId, updates }),
            }).catch(() => {});
          }
        }
      } else setError(en ? "Something went wrong. Try again." : "Algo salió mal. Intenta de nuevo.");
    } catch { setError(en ? "Connection error. Try again." : "Error de conexión. Intenta de nuevo."); }
    finally { setSending(false); }
  };

  const tripLabel = (() => {
    if (!kickoff) return "";
    const city = String(kickoff.city || "").split(",")[0]?.trim();
    const MAP = { CTG:"Cartagena", MDE:"Medellín", BOG:"Bogotá", CDMX:"Ciudad de México", TUL:"Tulum" };
    const name = kickoff.tripName || kickoff.guestName || "";
    return name;
  })();

  const inp = "w-full border border-neutral-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-neutral-400 bg-white";
  const lbl = "block text-[11px] font-semibold text-neutral-500 uppercase tracking-wider mb-1";
  const sel = inp + " appearance-none";

  if (loading) return <div className="min-h-screen flex items-center justify-center bg-stone-50"><p className="text-sm text-neutral-400">{en?"Loading…":"Cargando…"}</p></div>;

  if (!kickoffId) return (
    <div className="min-h-screen flex items-center justify-center bg-stone-50 px-6">
      <div className="text-center"><div className="text-4xl mb-3">✈️</div>
        <p className="text-neutral-500 text-sm">{en?"No trip found. Check your link.":"No se encontró el viaje. Revisa tu link."}</p>
      </div>
    </div>
  );

  if (done) return (
    <div className="min-h-screen flex items-center justify-center bg-stone-50 px-6">
      <div className="text-center max-w-sm">
        <div className="text-5xl mb-4">🎉</div>
        <h2 className="text-xl font-semibold text-neutral-800 mb-2">{en?"All done!":"¡Listo!"}</h2>
        <p className="text-neutral-500 text-sm mb-6">{en?"Your info has been received. We'll have everything ready for your arrival.":"Tu información fue recibida. Tendremos todo listo para tu llegada."}</p>
        <button onClick={() => { setDone(false); setForm(empty()); }} className="text-sm text-neutral-600 underline">
          {en?"Add another person":"Agregar otra persona"}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-stone-50 pb-16">
      {/* Header */}
      <div style={{ background:"linear-gradient(135deg,#1a1a2e 0%,#16213e 60%,#0f3460 100%)" }} className="px-6 pt-10 pb-8">
        <div className="max-w-lg mx-auto">
          <div className="flex justify-between items-start mb-4">
            <div>
              <img src="/logo.png" alt="Two Travel" style={{height:22,filter:"brightness(0) invert(1)",marginBottom:10,opacity:.85}} />
              <h1 className="text-white text-2xl font-bold">Pre Check-in Form</h1>
              {tripLabel && <p className="text-white/70 text-sm font-semibold mt-1">{tripLabel}</p>}
            </div>
            <button onClick={() => setLang(en?"es":"en")}
              className="text-white/60 text-xs border border-white/20 rounded-full px-3 py-1 hover:bg-white/10">
              {en?"ES":"EN"}
            </button>
          </div>
          <p className="text-white/70 text-sm leading-relaxed">
            {en
              ? "Share this form with your entire group so we can prepare every detail of your stay in advance."
              : "Comparte este formulario con todo tu grupo para que podamos preparar cada detalle de tu estadía con anticipación."}
          </p>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-5 mt-6 space-y-5">

        {/* 1. Personal */}
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-neutral-100">
          <h3 className="text-sm font-semibold text-neutral-700 mb-4 flex items-center gap-2">🪪 {en?"Personal Info":"Información Personal"}</h3>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={lbl}>{en?"First name *":"Nombre *"}</label>
                <input value={form.firstName} onChange={set("firstName")} className={inp}
                  placeholder={en?"First name":"Nombre"} />
              </div>
              <div>
                <label className={lbl}>{en?"Last name *":"Apellido *"}</label>
                <input value={form.lastName} onChange={set("lastName")} className={inp}
                  placeholder={en?"Last name":"Apellido"} />
              </div>
            </div>
            <div>
              <label className={lbl}>{en?"Email":"Correo electrónico"}</label>
              <input type="email" value={form.email} onChange={set("email")} className={inp} placeholder="email@example.com" />
            </div>
            <div>
              <label className={lbl}>{en?"Mobile / WhatsApp":"Celular / WhatsApp"}</label>
              <input type="tel" value={form.phone} onChange={set("phone")} className={inp} placeholder="+1 305 000 0000" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={lbl}>{en?"ID Type *":"Tipo de ID *"}</label>
                <select value={form.idType} onChange={set("idType")} className={sel}>
                  <option value="Passport">{en?"Passport":"Pasaporte"}</option>
                  <option value="ID Card">{en?"ID Card":"Cédula"}</option>
                </select>
              </div>
              <div>
                <label className={lbl}>{en?"ID Number *":"Número de ID *"}</label>
                <input value={form.idNumber} onChange={set("idNumber")} className={inp} placeholder="AB123456" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={lbl}>{en?"Date of birth":"Fecha de nacimiento"}</label>
                <input type="date" value={form.dob} onChange={set("dob")} className={inp} />
              </div>
              <div>
                <label className={lbl}>{en?"Gender":"Género"}</label>
                <select value={form.gender} onChange={set("gender")} className={sel}>
                  <option value="">{en?"Select…":"Seleccionar…"}</option>
                  <option value="Male">{en?"Male":"Masculino"}</option>
                  <option value="Female">{en?"Female":"Femenino"}</option>
                  <option value="Non-binary">Non-binary</option>
                  <option value="Prefer not to say">{en?"Prefer not to say":"Prefiero no decir"}</option>
                </select>
              </div>
            </div>
            <div>
              <label className={lbl}>{en?"Nationality":"Nacionalidad"}</label>
              <input value={form.nationality} onChange={set("nationality")} className={inp}
                placeholder={en?"e.g. American, Colombian…":"ej. Colombiano, Americano…"} />
            </div>
          </div>
        </div>

        {/* 2. Dietary */}
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-neutral-100">
          <h3 className="text-sm font-semibold text-neutral-700 mb-4 flex items-center gap-2">🥗 {en?"Food & Health":"Alimentación y Salud"}</h3>
          <div className="space-y-3">
            <div>
              <label className={lbl}>{en?"Food restrictions *":"Restricciones alimentarias *"}</label>
              <textarea value={form.foodRestrictions} onChange={set("foodRestrictions")} rows={2} className={inp + " resize-none"}
                placeholder={en?"Gluten-free, vegan, kosher… or None":"Sin gluten, vegano, kosher… o Ninguna"} />
            </div>
            <div>
              <label className={lbl}>{en?"Allergies / Medical conditions *":"Alergias / Condiciones médicas *"}</label>
              <textarea value={form.allergies} onChange={set("allergies")} rows={2} className={inp + " resize-none"}
                placeholder={en?"Nut allergy, asthma… or None":"Alergia a nueces, asma… o Ninguna"} />
            </div>
          </div>
        </div>

        {/* 3. Arrival */}
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-neutral-100">
          <h3 className="text-sm font-semibold text-neutral-700 mb-4 flex items-center gap-2">🛬 {en?"Arrival Flight":"Vuelo de Llegada"}</h3>
          <div className="space-y-3">
            <div>
              <label className={lbl}>{en?"Flight code *":"Código de vuelo *"}</label>
              <input value={form.arrivalFlight} onChange={set("arrivalFlight")} className={inp} placeholder={en?"AV204, AA2173…":"AV204, AA2173…"} />
              <p className="text-[10px] text-neutral-400 mt-1">{en?"Enter the full flight code (e.g. AV204, AA2173)":"Ingresa el código completo del vuelo (ej. AV204, AA2173)"}</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={lbl}>{en?"Arrival date *":"Fecha de llegada *"}</label>
                <input type="date" value={form.arrivalDate} onChange={set("arrivalDate")} className={inp} />
              </div>
              <div>
                <label className={lbl}>{en?"Arrival time *":"Hora de llegada *"}</label>
                <input type="time" value={form.arrivalTime} onChange={set("arrivalTime")} className={inp} />
              </div>
            </div>
          </div>
        </div>

        {/* 3b. Domestic Flight (only shown when kickoff has 2 cities) */}
        {kickoff && String(kickoff.city || "").includes(",") && (
          <div className="bg-white rounded-2xl p-5 shadow-sm border border-neutral-100">
            <h3 className="text-sm font-semibold text-neutral-700 mb-1 flex items-center gap-2">✈️ {en?"Domestic / Connecting Flight":"Vuelo Doméstico / Conexión"}</h3>
            <p className="text-xs text-neutral-400 mb-4">{en?"If you have a connecting or domestic flight between cities.":"Si tienes un vuelo doméstico o de conexión entre ciudades."}</p>
            <div className="space-y-3">
              <div>
                <label className={lbl}>{en?"Flight code":"Código de vuelo"}</label>
                <input value={form.domesticFlight} onChange={set("domesticFlight")} className={inp} placeholder="AV8501, AV204…" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={lbl}>{en?"Date":"Fecha"}</label>
                  <input type="date" value={form.domesticDate} onChange={set("domesticDate")} className={inp} />
                </div>
                <div>
                  <label className={lbl}>{en?"Time":"Hora"}</label>
                  <input type="time" value={form.domesticTime} onChange={set("domesticTime")} className={inp} />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 4. Departure */}
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-neutral-100">
          <h3 className="text-sm font-semibold text-neutral-700 mb-4 flex items-center gap-2">🛫 {en?"Departure Flight":"Vuelo de Salida"}</h3>
          <div className="space-y-3">
            <div>
              <label className={lbl}>{en?"Flight code *":"Código de vuelo *"}</label>
              <input value={form.departureFlight} onChange={set("departureFlight")} className={inp} placeholder={en?"AV205, AA2174…":"AV205, AA2174…"} />
              <p className="text-[10px] text-neutral-400 mt-1">{en?"Enter the full flight code (e.g. AV205, AA2174)":"Ingresa el código completo del vuelo (ej. AV205, AA2174)"}</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={lbl}>{en?"Departure date *":"Fecha de salida *"}</label>
                <input type="date" value={form.departureDate} onChange={set("departureDate")} className={inp}
                  min={form.arrivalDate ? new Date(new Date(form.arrivalDate + "T12:00:00").getTime() + 86400000).toISOString().slice(0,10) : undefined} />
              </div>
              <div>
                <label className={lbl}>{en?"Departure time *":"Hora de salida *"}</label>
                <input type="time" value={form.departureTime} onChange={set("departureTime")} className={inp} />
              </div>
            </div>
          </div>
        </div>

        {/* 5. Extras */}
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-neutral-100">
          <h3 className="text-sm font-semibold text-neutral-700 mb-4 flex items-center gap-2">✨ {en?"A few more things":"Últimas preguntas"}</h3>
          <div className="space-y-4">
            <label className="flex items-start gap-3 cursor-pointer">
              <input type="checkbox" checked={form.photoPermission === "yes"} onChange={setCheck("photoPermission")}
                className="mt-0.5 w-4 h-4 accent-neutral-800 shrink-0" />
              <span className="text-sm text-neutral-600 leading-relaxed">
                {en
                  ? "I give permission to Two Travel to use my photos and videos for social media and marketing purposes."
                  : "Autorizo a Two Travel a usar mis fotos y videos en redes sociales y materiales de marketing."}
              </span>
            </label>
            <label className="flex items-start gap-3 cursor-pointer">
              <input type="checkbox" checked={form.isGroupContact === "yes"} onChange={setCheck("isGroupContact")}
                className="mt-0.5 w-4 h-4 accent-neutral-800 shrink-0" />
              <span className="text-sm text-neutral-600">
                {en?"I am the main contact for this group.":"Soy el contacto principal del grupo."}
              </span>
            </label>
          </div>
        </div>

        {error && <p className="text-red-500 text-sm text-center">{error}</p>}

        <button onClick={submit} disabled={sending}
          className="w-full py-4 rounded-2xl text-white font-semibold text-sm transition-all"
          style={{ background: sending ? "#9ca3af" : "linear-gradient(135deg,#1a1a2e,#0f3460)" }}>
          {sending ? (en?"Sending…":"Enviando…") : (en?"Submit my info →":"Enviar mi información →")}
        </button>

        <p className="text-center text-[10px] text-neutral-400 pb-4">
          {en?"Your information is kept private and used only to prepare your trip.":"Tu información es privada y se usa únicamente para preparar tu viaje."}
        </p>

      </div>
    </div>
  );
}

function BreakfastCatalog() {
  const GAS_URL   = import.meta.env.VITE_GAS_URL;
  const params      = new URLSearchParams(window.location.search);
  const kickoffId   = params.get("kickoffId") || "";
  const gsParam     = parseInt(params.get("groupSize")) || 0;
  const tierParam   = params.get("groupTier") || "1-5";
  const currParam   = params.get("currency")  || "USD";
  const initTier    = gsParam > 0
    ? (gsParam <= 5 ? "1-5" : gsParam <= 10 ? "6-10" : "11-20")
    : (BREAKFAST_TIERS.includes(tierParam) ? tierParam : "1-5");
  const urlNights = (() => {
    const a = params.get("arrivalDate"), d = params.get("departureDate");
    if (!a || !d) return 0;
    const n = Math.round((new Date(d) - new Date(a)) / 86400000);
    return n > 0 ? n : 0;
  })();

  const EMPTY_CAT = () => ({ full: false, checked: {} });
  const EMPTY_DAY = () => ({ status: "pending", traditional: EMPTY_CAT(), american: EMPTY_CAT(), healthy: EMPTY_CAT() });

  // Migrate old format { mode, menuId, checked } → new per-category format
  const migrateDay = (old) => {
    if (!old) return EMPTY_DAY();
    if (old.traditional !== undefined || old.american !== undefined || old.healthy !== undefined) return old;
    const result = EMPTY_DAY();
    if (old.mode === "full" && old.menuId && result[old.menuId]) {
      result[old.menuId].full = true;
    } else if (old.checked) {
      Object.entries(old.checked).forEach(([key, val]) => {
        if (!val) return;
        const ci = key.indexOf(":");
        if (ci >= 0) {
          const catId = key.slice(0, ci), itemName = key.slice(ci + 1);
          if (result[catId]) result[catId].checked[itemName] = true;
        }
      });
    }
    return result;
  };

  const [lang,        setLang]        = React.useState(params.get("lang") === "es" ? "es" : "en");
  const [tier,        setTier]        = React.useState(initTier);
  const [currency,    setCurrency]    = React.useState("USD");
  const [groupSize,   setGroupSize]   = React.useState(gsParam > 0 ? gsParam : null);
  const [stayNights,  setStayNights]  = React.useState(urlNights || 1);
  const [guestName,   setGuestName]   = React.useState(params.get("guestName") || "");
  const [currentDay,  setCurrentDay]  = React.useState(0);
  const [loading,     setLoading]     = React.useState(!!kickoffId);
  const [dayOrders,   setDayOrders]   = React.useState(() => {
    const days = Array.from({ length: urlNights || 1 }, EMPTY_DAY);
    // Arrival day (day 1) never has villa breakfast
    if (days.length > 0) days[0] = { ...days[0], status: "no-breakfast" };
    return days;
  });
  const [notes,           setNotes]           = React.useState("");
  const [sent,            setSent]            = React.useState(false);
  const [sending,         setSending]         = React.useState(false);
  const [fxRate,          setFxRate]          = React.useState(3013);
  const [menuOverrides,   setMenuOverrides]   = React.useState({});
  const [arrivalDate,      setArrivalDate]      = React.useState(params.get("arrivalDate") || "");
  const [checkInFormUrl,   setCheckInFormUrl]   = React.useState("");
  const [coverPhotoId,     setCoverPhotoId]     = React.useState("");
  const [kickoffConcierge, setKickoffConcierge] = React.useState("");
  const autosaveRef = React.useRef(null);

  React.useEffect(() => {
    fetch("https://open.er-api.com/v6/latest/USD")
      .then(r => r.json())
      .then(d => { const cop = d?.rates?.COP; if (cop > 500) setFxRate(Math.round(cop)); })
      .catch(() => {});
  }, []);

  React.useEffect(() => {
    fetch(`${GAS_URL}?action=getMenuConfig`)
      .then(r => r.json())
      .then(d => { if (d?.ok && d.data) setMenuOverrides(d.data); })
      .catch(() => {});
  }, []);

  React.useEffect(() => {
    if (!kickoffId) { setLoading(false); return; }
    getKickoffByIdFromSheet(kickoffId)
      .then(k => {
        if (!k) return;
        // nights from dates always wins — computed first, used to clamp saved orders
        let dateNights = 0;
        if (!urlNights && k.arrivalDate && k.departureDate) {
          dateNights = Math.round((new Date(k.departureDate) - new Date(k.arrivalDate)) / 86400000);
          if (dateNights > 0) setStayNights(dateNights);
        }
        if (!gsParam) {
          const gs = parseInt(k.groupSize) || 0;
          if (gs > 0) {
            setGroupSize(gs);
            setTier(gs <= 5 ? "1-5" : gs <= 10 ? "6-10" : "11-20");
          } else {
            try {
              const qa = JSON.parse(k.quizAnswers || "{}");
              const qgs = parseInt(qa.groupSize || qa.pax) || 0;
              if (qgs > 0) { setGroupSize(qgs); setTier(qgs <= 5 ? "1-5" : qgs <= 10 ? "6-10" : "11-20"); }
            } catch {}
          }
        }
        if (!params.get("guestName")) setGuestName(k.tripName || k.guestName || "");
        if (!params.get("arrivalDate") && k.arrivalDate) setArrivalDate(k.arrivalDate);
        if (k.checkInFormUrl) setCheckInFormUrl(k.checkInFormUrl);
        if (k.breakfastOrderJson) {
          try {
            const saved = JSON.parse(k.breakfastOrderJson);
            if (saved.dayOrders?.length) {
              // dates take priority; only fall back to saved nights if no dates
              const nights = dateNights > 0 ? dateNights : (saved.stayNights || saved.dayOrders.length);
              setStayNights(nights);
              const orders = saved.dayOrders.map(migrateDay);
              // pad or trim saved orders to match actual nights
              const adjusted = nights > orders.length
                ? [...orders, ...Array.from({ length: nights - orders.length }, EMPTY_DAY)]
                : orders.slice(0, nights);
              // Arrival day never has villa breakfast — enforce even on loaded data
              if (adjusted.length > 0 && adjusted[0].status === "pending")
                adjusted[0] = { ...adjusted[0], status: "no-breakfast" };
              setDayOrders(adjusted);
            }
            if (saved.notes) setNotes(saved.notes);
            if (saved.tier && BREAKFAST_TIERS.includes(saved.tier)) setTier(saved.tier);
            // currency always resets to USD on load — don't restore saved preference
          } catch {}
        }
        if (k.coverPhotoId) setCoverPhotoId(k.coverPhotoId);
        const cn = k.concierge || k.assignedConciergeName || "";
        if (cn) setKickoffConcierge(cn);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kickoffId]);

  React.useEffect(() => {
    setDayOrders(prev => {
      if (prev.length === stayNights) return prev;
      if (prev.length < stayNights)
        return [...prev, ...Array.from({ length: stayNights - prev.length }, EMPTY_DAY)];
      return prev.slice(0, stayNights);
    });
  }, [stayNights]);

  const en      = lang === "en";
  const tierIdx = BREAKFAST_TIERS.indexOf(tier);

  const fmt = (cop) => currency === "USD"
    ? `$${(cop / fxRate).toFixed(0)} USD`
    : `$${cop.toLocaleString("es-CO")} COP`;

  const getDayLabel = (i) => {
    if (arrivalDate) {
      const d = new Date(arrivalDate + "T12:00:00");
      d.setDate(d.getDate() + i + 1); // breakfast starts day 2 (day 1 = check-in, no breakfast)
      const wd = d.toLocaleDateString(en ? "en-US" : "es-CO", { weekday: "short" });
      return `${wd} ${d.getDate()}`;
    }
    return en ? `Day ${i+1}` : `Día ${i+1}`;
  };

  const getItemPrices = (menuId, item) => {
    const ov = menuOverrides[`bf:${menuId}:${item.name}`];
    if (!ov) return item.prices;
    return [ov.p0 ?? item.prices[0], ov.p1 ?? item.prices[1], ov.p2 ?? item.prices[2]];
  };

  const getMenuFullPrice = (menu) => {
    const ov = menuOverrides[`bf:${menu.id}:_full`];
    if (!ov) return menu.fullPrice;
    return [ov.p0 ?? menu.fullPrice[0], ov.p1 ?? menu.fullPrice[1], ov.p2 ?? menu.fullPrice[2]];
  };

  const catPrice = (cat, menu) => {
    if (!cat || !menu) return 0;
    if (cat.full) return getMenuFullPrice(menu)[tierIdx] || 0;
    return menu.sections.flatMap(s => s.items)
      .reduce((s, it) => cat.checked[it.name] ? s + (getItemPrices(menu.id, it)[tierIdx] || 0) : s, 0);
  };

  const dayPrice = (order) =>
    BREAKFAST_MENUS.reduce((s, menu) => s + catPrice(order[menu.id], menu), 0);

  const tripTotal = dayOrders.reduce((s, o) => s + dayPrice(o), 0);

  const doAutosave = (orders, notesVal) => {
    if (!kickoffId) return;
    clearTimeout(autosaveRef.current);
    autosaveRef.current = setTimeout(() => {
      updateKickoffInSheet(kickoffId, {
        breakfastOrderJson: JSON.stringify({ dayOrders: orders, tier, currency, notes: notesVal, stayNights }),
      }).catch(() => {});
    }, 1500);
  };

  const toggleFull = (dayIdx, catId) => {
    setDayOrders(prev => {
      const next = prev.map((d, i) => i !== dayIdx ? d : { ...d, [catId]: { ...d[catId], full: !d[catId].full } });
      doAutosave(next, notes);
      return next;
    });
  };

  const toggleItem = (dayIdx, catId, itemName) => {
    setDayOrders(prev => {
      const next = prev.map((d, i) => i !== dayIdx ? d : {
        ...d, [catId]: { ...d[catId], checked: { ...d[catId].checked, [itemName]: !d[catId].checked[itemName] } },
      });
      doAutosave(next, notes);
      return next;
    });
  };

  const setDayStatus = (dayIdx, status) => {
    setDayOrders(prev => {
      const next = prev.map((d, i) => i !== dayIdx ? d : { ...d, status });
      doAutosave(next, notes);
      return next;
    });
  };

  const dayHasAny = (order) =>
    order?.status === "no-breakfast" ||
    BREAKFAST_MENUS.some(m => order[m.id]?.full || Object.values(order[m.id]?.checked || {}).some(Boolean));

  const hasAnyOrder = dayOrders.some(dayHasAny);

  const handleSend = async () => {
    setSending(true);
    const paxLabel = groupSize ? `${groupSize} ${en ? "guests" : "personas"}` : `${tier} pax`;
    const lines = [];
    dayOrders.forEach((order, i) => {
      const dp = dayPrice(order);
      if (!dayHasAny(order)) return;
      if (order.status === "no-breakfast") {
        if (stayNights > 1) lines.push(`*${getDayLabel(i)} — ${en ? "No breakfast" : "Sin desayuno"}*`);
        if (stayNights > 1 && i < dayOrders.length - 1) lines.push("");
        return;
      }
      if (stayNights > 1) {
        const statusLabel = order.status === "confirmed" ? (en ? "Confirmed" : "Confirmado") : (en ? "Deciding" : "Aún decidiendo");
        lines.push(`*${getDayLabel(i)} — ${statusLabel}*`);
      }
      BREAKFAST_MENUS.forEach(menu => {
        const cat = order[menu.id];
        if (!cat) return;
        const catLabel = en ? menu.label : menu.label_es;
        if (cat.full) {
          lines.push(`  · ${catLabel}: ${en ? "Full Menu" : "Menú Completo"} — ${fmt(getMenuFullPrice(menu)[tierIdx])}`);
        } else {
          const items = menu.sections.flatMap(s => s.items).filter(it => cat.checked[it.name]);
          if (items.length) {
            const itemList = items.map(it => en ? it.name : it.name_es).join(", ");
            const itemTotal = items.reduce((s, it) => s + (getItemPrices(menu.id, it)[tierIdx] || 0), 0);
            lines.push(`  · ${catLabel}: ${itemList} — ${fmt(itemTotal)}`);
          }
        }
      });
      if (dp > 0) lines.push(`  ${en ? "Day total" : "Total día"}: ~${fmt(dp)}`);
      if (i < dayOrders.length - 1) lines.push("");
    });
    if (notes.trim()) lines.push(`\n📝 ${notes}`);
    if (tripTotal > 0) lines.push(`\n*${en ? "Trip total" : "Total viaje"}: ~${fmt(tripTotal)}*`);
    const text = `☕ *Breakfast* ${guestName ? `· ${guestName}` : ""} · ${paxLabel}\n\n${lines.join("\n")}`;
    const now = new Date().toISOString();
    try {
      await fetch(GAS_URL, { method:"POST", headers:{"Content-Type":"text/plain;charset=utf-8"},
        body: JSON.stringify({ action:"sendSlackMessage", payload:{ text, channelId:import.meta.env.VITE_SLACK_ORDERS_CHANNEL_ID||import.meta.env.VITE_SLACK_CHANNEL_ID||"C0BB4EPSAP4", slackToken:import.meta.env.VITE_SLACK_BOT_TOKEN||"" }}),
      });
      if (kickoffId) {
        updateKickoffInSheet(kickoffId, {
          breakfastOrder: text.replace(/\*/g,""),
          breakfastOrderAt: now,
          breakfastOrderJson: JSON.stringify({ dayOrders, tier, currency, notes, stayNights }),
        }).catch(() => {});
      }
    } catch {}
    setSent(true); setSending(false);
  };

  if (loading) return (
    <div style={{minHeight:"100vh",background:"#f7f4ef",display:"flex",alignItems:"center",justifyContent:"center"}}>
      <p style={{color:"#9a7d52",fontSize:13}}>Loading…</p>
    </div>
  );

  if (sent) return (
    <div style={{minHeight:"100vh",background:"#1a1814",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",fontFamily:"'Jost',sans-serif",textAlign:"center",padding:"0 24px",gap:16}}>
      <div style={{fontSize:48}}>☕</div>
      <p style={{fontSize:24,fontWeight:600,color:"#fff",margin:0}}>
        {en ? "Got it!" : "¡Listo!"}
      </p>
      <p style={{fontSize:14,color:"rgba(255,255,255,.6)",lineHeight:1.6,maxWidth:300,margin:0}}>
        {en
          ? "Your breakfast order has been sent to your concierge. We'll have everything ready for you."
          : "Tu pedido de desayuno fue enviado a tu concierge. Tendremos todo listo para ti."}
      </p>
      <p style={{fontSize:12,color:"rgba(255,255,255,.4)",margin:0}}>
        {en ? "You can come back anytime to make changes." : "Puedes volver cuando quieras para hacer cambios."}
      </p>
      <button onClick={() => setSent(false)}
        style={{marginTop:16,padding:"10px 24px",fontSize:13,color:"#fff",background:"rgba(255,255,255,.1)",border:"none",borderRadius:12,cursor:"pointer"}}>
        {en ? "✏️ Edit order" : "✏️ Editar pedido"}
      </button>
    </div>
  );

  const curOrder = dayOrders[currentDay] || EMPTY_DAY();

  return (
    <div style={{minHeight:"100vh",background:"#f7f4ef",fontFamily:"'Jost',sans-serif",color:"#1a1814"}}>
      {/* Header */}
      <div style={{background:"#1a1814"}}>
        <div style={{height:3,background:"linear-gradient(90deg,#9a7d52,#c9a96e,#9a7d52)"}}/>
        {/* Cover photo hero */}
        <div style={{position:"relative",height:200,overflow:"hidden"}}>
          <img
            src={coverPhotoId ? `https://lh3.googleusercontent.com/d/${coverPhotoId}` : "https://images.unsplash.com/photo-1567620905732-2d1ec7ab7445?w=800&q=80&fit=crop"}
            alt=""
            style={{width:"100%",height:"100%",objectFit:"cover",opacity:.55}}
            onError={e=>e.target.style.display="none"}/>
          <div style={{position:"absolute",inset:0,background:"linear-gradient(to top,rgba(0,0,0,.7) 0%,transparent 60%)",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"flex-end",paddingBottom:24,gap:6}}>
            <img src="/logo.png" alt="Two Travel" style={{height:18,filter:"brightness(0) invert(1)",opacity:.85}}/>
            <h1 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:26,fontWeight:500,color:"#f7f4ef",margin:0,textAlign:"center"}}>
              {en ? "Breakfast Menu" : "Menú de Desayuno"}
            </h1>
          </div>
        </div>
        <div style={{padding:"24px 24px 20px",textAlign:"center"}}>
          {kickoffConcierge && (
            <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:8,marginBottom:12}}>
              <div style={{width:26,height:26,borderRadius:"50%",background:"rgba(255,255,255,.15)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:10,color:"rgba(255,255,255,.8)",fontWeight:600,flexShrink:0}}>
                {kickoffConcierge.split(" ").map(w=>w[0]).slice(0,2).join("").toUpperCase()}
              </div>
              <span style={{fontSize:12,color:"rgba(255,255,255,.65)"}}>{kickoffConcierge}</span>
            </div>
          )}
          <p style={{fontSize:12,color:"#9a7d52",letterSpacing:".06em"}}>
            {guestName ? guestName + " · " : ""}
            {groupSize ? `${groupSize} ${en ? "guests" : "personas"}` : `${tier} ${en ? "guests" : "personas"}`}
          </p>
          <div style={{display:"flex",gap:8,justifyContent:"center",marginTop:16,flexWrap:"wrap"}}>
            {!groupSize && (
              <div style={{display:"flex",gap:4,background:"rgba(255,255,255,.08)",borderRadius:6,padding:3}}>
                {BREAKFAST_TIERS.map(t => (
                  <button key={t} onClick={() => setTier(t)} style={{
                    padding:"4px 12px",fontSize:11,borderRadius:4,border:"none",cursor:"pointer",transition:"all .15s",
                    background: tier === t ? "#9a7d52" : "transparent",
                    color: tier === t ? "#fff" : "rgba(255,255,255,.5)",
                  }}>{t} pax</button>
                ))}
              </div>
            )}
            <button onClick={() => setCurrency(c => c === "COP" ? "USD" : "COP")} style={{
              padding:"4px 14px",fontSize:11,background:"rgba(255,255,255,.08)",color:"rgba(255,255,255,.7)",
              border:"1px solid rgba(255,255,255,.15)",borderRadius:6,cursor:"pointer",
            }}>{currency} ⇄</button>
            <button onClick={() => setLang(l => l === "en" ? "es" : "en")} style={{
              padding:"4px 14px",fontSize:11,background:"rgba(255,255,255,.08)",color:"rgba(255,255,255,.7)",
              border:"1px solid rgba(255,255,255,.15)",borderRadius:6,cursor:"pointer",
            }}>{en ? "ES" : "EN"}</button>
          </div>
        </div>
      </div>

      {/* How it works */}
      <div style={{background:"#fdf8f2",borderBottom:"1px solid #e5ddd3",padding:"14px 20px"}}>
        <div style={{maxWidth:680,margin:"0 auto",display:"flex",gap:10,alignItems:"flex-start"}}>
          <span style={{fontSize:18,flexShrink:0}}>☕</span>
          <div>
            <p style={{fontSize:12,fontWeight:600,color:"#1a1814",marginBottom:3}}>
              {en ? "How it works" : "Cómo funciona"}
            </p>
            <p style={{fontSize:11,color:"#7a7570",lineHeight:1.6,margin:0}}>
              {en
                ? "Choose what you'd like for breakfast each day of your stay. You can mix categories — pick individual dishes or go for the full menu of a category. Prices are per day for the whole group."
                : "Elige lo que quieres para el desayuno cada día de tu estadía. Puedes combinar categorías — elige platos individuales o toma el menú completo de una categoría. Los precios son por día para todo el grupo."}
            </p>
          </div>
        </div>
        {fxRate > 500 && (
          <div style={{maxWidth:680,margin:"6px auto 0",display:"flex",justifyContent:"flex-end"}}>
            <span style={{fontSize:10,color:"#9ca3af",background:"#f3f4f6",borderRadius:9999,padding:"3px 12px"}}>
              {en ? `Exchange rate: 1 USD = COP ${fxRate.toLocaleString("es-CO")}` : `Tasa de cambio: 1 USD = COP ${fxRate.toLocaleString("es-CO")}`}
            </span>
          </div>
        )}
      </div>

      {/* Day tabs */}
      {stayNights > 1 && (
        <div style={{background:"#f0ebe3",borderBottom:"1px solid #e5ddd3",padding:"10px 20px",overflowX:"auto"}}>
          <div style={{display:"flex",gap:6,justifyContent:"center",flexWrap:"wrap"}}>
            {Array.from({ length: stayNights }, (_, i) => {
              const dayStatus = dayOrders[i]?.status;
              const noBreakfast = dayStatus === "no-breakfast";
              const confirmed   = dayStatus === "confirmed";
              const hasItems    = dayHasAny(dayOrders[i] || EMPTY_DAY());
              const isActive    = currentDay === i;
              return (
                <button key={i} onClick={() => setCurrentDay(i)} style={{
                  padding:"6px 16px", fontSize:11, fontWeight:500, letterSpacing:".06em",
                  border:`1.5px solid ${isActive ? (noBreakfast ? "#6b7280" : "#9a7d52") : "#d5ccc0"}`,
                  borderRadius:20, cursor:"pointer", transition:"all .15s", whiteSpace:"nowrap",
                  background: isActive ? (noBreakfast ? "#6b7280" : "#9a7d52") : "#fff",
                  color: isActive ? "#fff" : noBreakfast ? "#6b7280" : hasItems ? "#9a7d52" : "#7a7570",
                }}>
                  {getDayLabel(i)}
                  {noBreakfast && !isActive && <span style={{marginLeft:4,fontSize:9}}>✕</span>}
                  {confirmed && !noBreakfast && !isActive && <span style={{marginLeft:4,fontSize:9}}>✓</span>}
                  {hasItems && !confirmed && !noBreakfast && !isActive && <span style={{marginLeft:5,opacity:.7}}>·</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div style={{maxWidth:680,margin:"0 auto",padding:"24px 20px 40px"}}>

        {/* Status toggle for current day */}
        <div style={{display:"flex",gap:8,marginBottom:24,alignItems:"center"}}>
            <span style={{fontSize:11,color:"#7a7570",marginRight:4}}>{en ? "Status:" : "Estado:"}</span>
            {[
              { key:"pending",      label: en ? "Still deciding" : "Aún decidiendo", activeColor:"#9a7d52", activeBg:"#fdf8f2" },
              { key:"confirmed",    label: en ? "Confirmed"      : "Confirmado",      activeColor:"#16a34a", activeBg:"#dcfce7" },
              { key:"no-breakfast", label: en ? "No breakfast"   : "Sin desayuno",    activeColor:"#6b7280", activeBg:"#f3f4f6" },
            ].map(opt => {
              const active = curOrder.status === opt.key;
              return (
                <button key={opt.key} onClick={() => setDayStatus(currentDay, opt.key)} style={{
                  padding:"5px 14px", fontSize:11, fontWeight: active ? 600 : 400,
                  border:`1.5px solid ${active ? opt.activeColor : "#d5ccc0"}`,
                  borderRadius:20, cursor:"pointer", transition:"all .15s",
                  background: active ? opt.activeBg : "#fff",
                  color: active ? opt.activeColor : "#7a7570",
                }}>
                  {opt.label}
                </button>
              );
            })}
          </div>

        {/* Per-category selection — hidden when day is marked no-breakfast */}
        {curOrder.status === "no-breakfast" && (
          <div style={{textAlign:"center",padding:"32px 20px",color:"#9ca3af",fontSize:13}}>
            {en ? "No breakfast ordered for this day." : "Sin desayuno para este día."}
          </div>
        )}
        {curOrder.status !== "no-breakfast" && BREAKFAST_MENUS.map(menu => {
          const cat = curOrder[menu.id] || EMPTY_CAT();
          const cp = catPrice(cat, menu);
          const catLabel = en ? menu.label : menu.label_es;
          const BADGE_COLORS = { traditional:"#9a7d52", american:"#2563eb", healthy:"#16a34a" };
          const badgeColor = BADGE_COLORS[menu.id] || "#9a7d52";
          return (
            <div key={menu.id} style={{marginBottom:28,background:"#fff",borderRadius:10,border:"1px solid #e5ddd3",overflow:"hidden"}}>
              {/* Category header */}
              <div style={{padding:"12px 16px",background:"#f9f6f2",borderBottom:"1px solid #e5ddd3",display:"flex",alignItems:"center",gap:10}}>
                <span style={{fontSize:11,fontWeight:700,letterSpacing:".08em",textTransform:"uppercase",
                  color:badgeColor,background:`${badgeColor}18`,padding:"3px 10px",borderRadius:20}}>
                  {catLabel}
                </span>
                {cp > 0 && (
                  <span style={{fontSize:11,color:"#9a7d52",marginLeft:"auto",fontWeight:600}}>~{fmt(cp)}</span>
                )}
              </div>

              {/* Items */}
              <div style={{padding:"8px 12px"}}>
                {/* Full menu option — top */}
                <button onClick={() => toggleFull(currentDay, menu.id)} style={{
                  width:"100%",display:"flex",alignItems:"center",gap:12,padding:"12px 14px",
                  marginBottom:10,
                  background: cat.full ? `${badgeColor}12` : "#f9f6f2",
                  border:`1.5px solid ${cat.full ? badgeColor : "#d5ccc0"}`,
                  borderRadius:8,cursor:"pointer",textAlign:"left",transition:"all .12s",
                }}>
                  <div style={{
                    width:16,height:16,borderRadius:"50%",flexShrink:0,
                    border:`1.5px solid ${cat.full ? badgeColor : "#c8c0b8"}`,
                    background: cat.full ? badgeColor : "transparent",
                    display:"flex",alignItems:"center",justifyContent:"center",
                  }}>
                    {cat.full && <svg width="9" height="9" viewBox="0 0 10 10" fill="none"><path d="M1.5 5L4 7.5L8.5 2.5" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
                  </div>
                  <div style={{flex:1}}>
                    <p style={{fontSize:12,fontWeight:700,color: cat.full ? badgeColor : "#5a5550",marginBottom:1}}>
                      {en ? `✦ Full ${catLabel} Menu` : `✦ Menú Completo ${catLabel}`}
                    </p>
                    <p style={{fontSize:10,color:"#9a9590"}}>
                      {en ? "All dishes in shared portions for the group" : "Todos los platos en porciones compartidas para el grupo"}
                    </p>
                  </div>
                  <div style={{textAlign:"right",flexShrink:0}}>
                    <span style={{fontSize:15,fontWeight:700,color:badgeColor}}>{fmt(getMenuFullPrice(menu)[tierIdx])}</span>
                    <span style={{fontSize:9,color:"#b8b0a8",display:"block"}}>{en ? "/ day" : "/ día"}</span>
                  </div>
                </button>

                {menu.sections.map((sec, si) => (
                  <div key={si} style={{marginBottom:4}}>
                    {menu.sections.length > 1 && (
                      <p style={{fontSize:9,fontWeight:500,letterSpacing:".16em",textTransform:"uppercase",
                        color:"#b8b0a8",marginBottom:6,marginTop:si > 0 ? 10 : 4}}>
                        {en ? sec.label : sec.label_es}
                      </p>
                    )}
                    {sec.items.map((it, ii) => {
                      const on = !!cat.checked[it.name];
                      const disabled = cat.full;
                      return (
                        <button key={ii} onClick={() => !disabled && toggleItem(currentDay, menu.id, it.name)}
                          style={{
                            width:"100%",display:"flex",alignItems:"flex-start",gap:12,padding:"10px 12px",
                            background: on && !disabled ? `${badgeColor}0d` : "#fff",
                            border:`1px solid ${on && !disabled ? badgeColor : "#f0ebe3"}`,
                            borderRadius:6,marginBottom:4,cursor: disabled ? "default" : "pointer",
                            textAlign:"left",transition:"all .12s",opacity: disabled ? 0.45 : 1,
                          }}>
                          <div style={{
                            width:15,height:15,borderRadius:3,flexShrink:0,marginTop:2,
                            border:`1.5px solid ${on && !disabled ? badgeColor : "#c8c0b8"}`,
                            background: on && !disabled ? badgeColor : "transparent",
                            display:"flex",alignItems:"center",justifyContent:"center",
                          }}>
                            {on && !disabled && <svg width="9" height="9" viewBox="0 0 10 10" fill="none"><path d="M1.5 5L4 7.5L8.5 2.5" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
                          </div>
                          <div style={{flex:1,minWidth:0}}>
                            <p style={{fontSize:13,fontWeight:500,color:"#1a1814",marginBottom:1}}>
                              {en ? it.name : it.name_es}
                            </p>
                            {(en ? it.desc : it.desc_es) && (
                              <p style={{fontSize:11,color:"#9a9590",lineHeight:1.4}}>{en ? it.desc : it.desc_es}</p>
                            )}
                          </div>
                          <span style={{fontSize:12,fontWeight:500,color:badgeColor,flexShrink:0,marginLeft:8}}>
                            {fmt(getItemPrices(menu.id, it)[tierIdx])}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))}

              </div>
            </div>
          );
        })}

        {/* Order summary before submit */}
        {hasAnyOrder && (
          <div style={{background:"#fff",border:"1px solid #e5ddd3",borderRadius:10,overflow:"hidden",marginBottom:20}}>
            <div style={{padding:"12px 16px",background:"#f9f6f2",borderBottom:"1px solid #e5ddd3"}}>
              <p style={{fontSize:12,fontWeight:700,color:"#1a1814",letterSpacing:".04em"}}>
                {en ? "Order Summary" : "Resumen del pedido"}
              </p>
            </div>
            <div style={{padding:"12px 16px"}}>
              {dayOrders.map((order, i) => {
                const dp = dayPrice(order);
                if (!dayHasAny(order)) return null;
                const confirmed = order.status === "confirmed";
                return (
                  <div key={i} style={{marginBottom:12,paddingBottom:12,borderBottom: i < dayOrders.length - 1 ? "1px solid #f0ebe3" : "none"}}>
                    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:4}}>
                      <span style={{fontSize:12,fontWeight:600,color:"#1a1814"}}>
                        {stayNights > 1 ? getDayLabel(i) : (en ? "Your order" : "Tu pedido")}
                      </span>
                      <div style={{display:"flex",alignItems:"center",gap:8}}>
                        {stayNights > 1 && (
                          <span style={{fontSize:10,color: confirmed ? "#16a34a" : "#d97706",fontWeight:600}}>
                            {confirmed ? (en ? "Confirmed" : "Confirmado") : (en ? "Deciding" : "Aún decidiendo")}
                          </span>
                        )}
                        {dp > 0 && <span style={{fontSize:12,color:"#9a7d52",fontWeight:600}}>~{fmt(dp)}</span>}
                      </div>
                    </div>
                    {BREAKFAST_MENUS.map(menu => {
                      const cat = order[menu.id];
                      if (!cat) return null;
                      const catLabel = en ? menu.label : menu.label_es;
                      if (cat.full) return (
                        <p key={menu.id} style={{fontSize:11,color:"#7a7570",margin:"2px 0"}}>
                          · {catLabel}: {en ? "Full Menu" : "Menú Completo"}
                        </p>
                      );
                      const items = menu.sections.flatMap(s => s.items).filter(it => cat.checked[it.name]);
                      if (!items.length) return null;
                      return (
                        <p key={menu.id} style={{fontSize:11,color:"#7a7570",margin:"2px 0"}}>
                          · {catLabel}: {items.map(it => en ? it.name : it.name_es).join(", ")}
                        </p>
                      );
                    })}
                  </div>
                );
              })}
              {tripTotal > 0 && (
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",paddingTop:8,borderTop:"1px solid #e5ddd3"}}>
                  <span style={{fontSize:12,fontWeight:600,color:"#1a1814"}}>
                    {en ? "Estimated trip total" : "Total estimado del viaje"}
                  </span>
                  <span style={{fontSize:16,fontWeight:700,color:"#9a7d52"}}>~{fmt(tripTotal)}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Food restrictions note */}
        <p style={{fontSize:11,color:"#9a9590",fontStyle:"italic",marginBottom:8,lineHeight:1.6}}>
          {en
            ? "Note: Basic items (sugar, salt, oil, napkins) are not included. An additional cost of $10–$20 USD may apply."
            : "Nota: Los básicos (azúcar, sal, aceite, servilletas) no están incluidos. Puede aplicar un costo adicional de $10–$20 USD."}
        </p>
        <p style={{fontSize:11,color:"#9a9590",marginBottom:4,lineHeight:1.6}}>
          {en
            ? "Note: USD prices are approximate and may vary based on the exchange rate on the day of purchase."
            : "Nota: Los precios en USD son aproximados y pueden variar según la tasa de cambio del día de la compra."}
        </p>
        <p style={{fontSize:11,color:"#9a9590",marginBottom:8,lineHeight:1.6}}>
          {en
            ? "Dietary restrictions or allergies? Please include them in your pre check-in form — your concierge will have that information ready."
            : "¿Restricciones alimentarias o alergias? Inclúyelas en tu formulario de pre check-in — tu concierge ya tendrá esa información."}
          {checkInFormUrl && <>{" "}<a href={checkInFormUrl} target="_blank" rel="noreferrer" style={{color:"#9a7d52",textDecoration:"underline"}}>{en ? "Open pre check-in form →" : "Abrir formulario →"}</a></>}
        </p>
        <textarea value={notes} onChange={e => { setNotes(e.target.value); doAutosave(dayOrders, e.target.value); }} rows={2}
          placeholder={en ? "Any specific requests for your breakfast order…" : "Peticiones específicas para tu pedido de desayuno…"}
          style={{width:"100%",background:"#fff",border:"1px solid #e5ddd3",borderRadius:6,padding:"10px 14px",
            fontSize:13,color:"#1a1814",outline:"none",resize:"none",marginBottom:20,fontFamily:"'Jost',sans-serif",boxSizing:"border-box"}}/>

        <button onClick={handleSend} disabled={!hasAnyOrder || sending} style={{
          width:"100%",padding:"14px",fontSize:12,fontWeight:500,letterSpacing:".1em",textTransform:"uppercase",
          background: hasAnyOrder ? "#1a1814" : "#ccc",color:"#fff",border:"none",borderRadius:6,
          cursor: hasAnyOrder ? "pointer" : "default",transition:"background .15s",
        }}>
          {sending ? (en ? "Sending…" : "Enviando…") : (en ? "Send order to concierge" : "Enviar pedido al concierge")}
        </button>
      </div>
    </div>
  );
}

// ─── AUTH ────────────────────────────────────────────────────────────────────
// Change PINs and roles here. Roles: "admin" | "concierge" | "sales" | "viewer"
// ─── ROLES ───────────────────────────────────────────────────────
const ROLE_META = {
  admin:     { label: "Admin",     color: "#fff", bg: "#111",    border: "#111"    },
  concierge: { label: "Concierge", color: "#fff", bg: "#2563eb", border: "#2563eb" },
  junior:    { label: "Junior",    color: "#fff", bg: "#059669", border: "#059669" },
  finance:   { label: "Finanzas",  color: "#fff", bg: "#d97706", border: "#d97706" },
  marketing: { label: "Marketing", color: "#fff", bg: "#7c3aed", border: "#7c3aed" },
  bodas:     { label: "Two Lovers", color: "#fff", bg: "#be185d", border: "#be185d" },
};

// Modes each role can access
const PAGOS_MODES = ["pagos","f-proveedores"];
const FINANCE_MODES = ["pagos","f-cashflow","f-movimientos","f-reservaciones","f-cierre","f-templates","f-proveedores","f-checkin","f-transporte"];
const ROLE_ACCESS = {
  admin:     ["concierge","clientes-checkin","clientes-bodas","dashboard","kpi","tasks","soporte","soporte-dashboard","reuniones","users","bodas","bodas-mesas","tareas-bodas","bodas-directorio","tickets",...FINANCE_MODES],
  concierge: ["concierge","clientes-checkin","clientes-bodas","dashboard","kpi","tasks","soporte","soporte-dashboard","reuniones","tickets","f-checkin","f-transporte",...FINANCE_MODES],
  junior:    ["clientes-checkin","dashboard","tickets","f-checkin","f-transporte",...FINANCE_MODES],
  finance:   ["dashboard","concierge","clientes-checkin","tickets","f-checkin","f-transporte",...FINANCE_MODES],
  marketing: ["dashboard","tickets",...PAGOS_MODES],
  bodas:     ["bodas","bodas-mesas","tareas-bodas","bodas-directorio","tasks","dashboard","tickets",...PAGOS_MODES],
  pending:   [...PAGOS_MODES],
};

const PROTECTED_MODES = new Set(["concierge","clientes-checkin","clientes-bodas","dashboard","kpi","tasks","soporte","soporte-dashboard","reuniones","users","bodas","bodas-mesas","tareas-bodas","bodas-directorio","tickets","pagos","f-cashflow","f-movimientos","f-reservaciones","f-cierre","f-templates","f-proveedores","f-checkin","f-transporte"]);

// ─── ITINERARY CATALOG (client-facing viewer) ─────────────────────
const GAS_URL_IC = import.meta.env.VITE_GAS_URL;

function renderMd(text) {
  if (!text) return null;
  const re = /\[([^\]]+)\]\((https?:\/\/[^)]+)\)|\*\*([^*]+)\*\*/g;
  const nodes = []; let last = 0, m, k = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    if (m[1] !== undefined) {
      nodes.push(<a key={k++} href={m[2]} target="_blank" rel="noopener noreferrer"
        style={{color:"#9a7d52",fontWeight:600,textDecoration:"none"}}>{m[1]}</a>);
    } else {
      nodes.push(<strong key={k++}>{m[3]}</strong>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function ItineraryCatalog() {
  const params    = new URLSearchParams(window.location.search);
  const kickoffId = params.get("kickoffId") || "";
  const [lang, setLang]   = React.useState(params.get("lang") === "es" ? "es" : "en");
  const [kickoff, setKickoff] = React.useState(null);
  const [loading, setLoading] = React.useState(!!kickoffId);
  const [currentDay, setCurrentDay] = React.useState(0);
  const en = lang === "en";

  React.useEffect(() => {
    if (!kickoffId) { setLoading(false); return; }
    getKickoffByIdFromSheet(kickoffId)
      .then(k => { if (k) setKickoff(k); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [kickoffId]);

  // Build ordered days from cart + dayMeta
  const buildDays = (k) => {
    const parseArr = (v) => { try { return Array.isArray(v) ? v : JSON.parse(v || "[]"); } catch { return []; } };
    const cart    = parseArr(k.cart);
    const dayMeta = parseArr(k.dayMeta);
    const metaLabels = dayMeta.map(dm => dm.label);
    const orphans = [...new Set(cart.map(i => i.dayLabel || "").filter(l => l && !metaLabels.includes(l)))];
    return [...metaLabels, ...orphans].map(label => {
      const meta  = dayMeta.find(dm => dm.label === label) || { label, title: "", date: "" };
      const items = cart
        .filter(i => (i.dayLabel || "") === label)
        .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));
      return { label, title: meta.title || "", date: meta.date || "", items };
    });
  };

  if (loading) return (
    <div style={{minHeight:"100vh",background:"#1a1814",display:"flex",alignItems:"center",justifyContent:"center"}}>
      <p style={{color:"rgba(255,255,255,.4)",fontSize:13,fontFamily:"'Jost',sans-serif"}}>Cargando…</p>
    </div>
  );

  if (!kickoffId || !kickoff) return (
    <div style={{minHeight:"100vh",background:"#f7f4ef",display:"flex",alignItems:"center",justifyContent:"center",fontFamily:"'Jost',sans-serif"}}>
      <p style={{color:"#9a7d52",fontSize:14}}>Itinerario no encontrado.</p>
    </div>
  );

  const days = buildDays(kickoff);
  const day  = days[currentDay];
  const guestName = kickoff.guestName || "";
  const coverPhotoId = kickoff.coverPhotoId || "";
  const concierge = kickoff.concierge || kickoff.assignedConciergeName || "";

  return (
    <div style={{minHeight:"100vh",background:"#f7f4ef",fontFamily:"'Jost',sans-serif",color:"#1a1814"}}>

      {/* ── Hero ── */}
      <div style={{background:"#1a1814",position:"relative"}}>
        {coverPhotoId && (
          <div style={{position:"relative",height:220,overflow:"hidden"}}>
            <img src={`https://lh3.googleusercontent.com/d/${coverPhotoId}`} alt=""
              style={{width:"100%",height:"100%",objectFit:"cover",opacity:.5}}
              onError={e=>e.target.style.display="none"}/>
            <div style={{position:"absolute",inset:0,background:"linear-gradient(to top,rgba(0,0,0,.75) 0%,transparent 55%)"}}/>
          </div>
        )}
        <div style={{padding: coverPhotoId ? "0 20px 22px" : "28px 20px 22px",
          position: coverPhotoId ? "absolute" : "static",
          bottom: coverPhotoId ? 0 : "auto", left:0, right:0,
          textAlign:"center"}}>
          <img src="/logo.png" alt="Two Travel"
            style={{height:18,filter:"brightness(0) invert(1)",opacity:.85,marginBottom:10,display:"block",margin:"0 auto 10px"}}/>
          <h1 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:28,fontWeight:500,color:"#f7f4ef",margin:"0 0 4px"}}>
            {en ? "Your Itinerary" : "Tu Itinerario"}
          </h1>
          {guestName && (
            <p style={{fontSize:12,color:"rgba(255,255,255,.55)",margin:0}}>{guestName}</p>
          )}
        </div>
      </div>

      {/* ── Concierge strip ── */}
      {concierge && (
        <div style={{background:"#fff",borderBottom:"1px solid #e5ddd3",padding:"10px 20px",display:"flex",alignItems:"center",justifyContent:"space-between"}}>
          <div style={{display:"flex",alignItems:"center",gap:10}}>
            <div style={{width:30,height:30,borderRadius:"50%",background:"#e8e2d9",display:"flex",alignItems:"center",justifyContent:"center",fontSize:11,color:"#9a7d52",fontWeight:600,flexShrink:0}}>
              {concierge.split(" ").map(w=>w[0]).slice(0,2).join("").toUpperCase()}
            </div>
            <div>
              <div style={{fontSize:10,color:"#9a9080",textTransform:"uppercase",letterSpacing:".06em"}}>{en?"Your Concierge":"Tu Concierge"}</div>
              <div style={{fontSize:12,fontWeight:600,color:"#1a1814"}}>{concierge}</div>
            </div>
          </div>
          <button onClick={()=>setLang(l=>l==="en"?"es":"en")}
            style={{padding:"4px 12px",fontSize:11,background:"#f5f0e8",border:"1px solid #e5ddd3",borderRadius:20,cursor:"pointer",color:"#9a7d52",fontWeight:500}}>
            {en?"ES":"EN"}
          </button>
        </div>
      )}

      {/* ── Day tabs ── */}
      {days.length > 1 && (
        <div style={{background:"#fff",borderBottom:"1px solid #e5ddd3",overflowX:"auto",flexShrink:0}}>
          <div style={{display:"flex",gap:4,padding:"10px 16px",whiteSpace:"nowrap"}}>
            {days.map((d,i) => (
              <button key={i} onClick={()=>setCurrentDay(i)} style={{
                padding:"5px 14px",borderRadius:20,border:"none",cursor:"pointer",fontSize:11,fontWeight:500,flexShrink:0,
                background: currentDay===i ? "#1a1814" : "#f5f0e8",
                color:      currentDay===i ? "#fff"    : "#7a7570",
              }}>
                {en?"Day":"Día"} {i+1}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Day content ── */}
      {day ? (
        <div style={{maxWidth:680,margin:"0 auto",padding:"20px 16px 80px"}}>
          {/* Day header */}
          <div style={{marginBottom:20}}>
            <h2 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:24,fontWeight:500,margin:"0 0 2px"}}>
              {day.label}
            </h2>
            {day.title && <p style={{fontSize:13,color:"#9a7d52",margin:0}}>{day.title}</p>}
            {day.date && (
              <p style={{fontSize:11,color:"#b0a090",margin:"4px 0 0"}}>
                {new Date(day.date+"T12:00:00").toLocaleDateString(en?"en-US":"es-CO",{weekday:"long",month:"long",day:"numeric"})}
              </p>
            )}
          </div>

          {day.items.length === 0 && (
            <p style={{color:"#b0a090",fontSize:13,textAlign:"center",padding:"40px 0"}}>
              {en?"No events planned for this day.":"No hay eventos para este día."}
            </p>
          )}

          {/* Events */}
          <div style={{display:"flex",flexDirection:"column",gap:12}}>
            {day.items.map((it, i) => {
              const imgs = (() => {
                const arr = Array.isArray(it.images) ? it.images : [];
                const s   = it.image || "";
                const all = [...arr]; if (s && !all.includes(s)) all.unshift(s);
                return all.filter(Boolean);
              })();
              return (
                <div key={i} style={{background:"#fff",borderRadius:14,border:"1px solid #e5ddd3",overflow:"hidden",
                  display:"flex",flexDirection:"row"}}>
                  {/* Photos — left column always; grid for 2+ images */}
                  {imgs.length > 1 ? (
                    <div style={{
                      width:"38%", flexShrink:0, overflow:"hidden",
                      display:"grid",
                      gridTemplateColumns: imgs.length >= 3 ? "60% 40%" : "1fr",
                      gridTemplateRows: "1fr 1fr",
                      gap:2, minHeight:120}}>
                      {imgs.slice(0, 3).map((url, j) => (
                        <img key={j} src={url} alt="" style={{
                          width:"100%", height:"100%", objectFit:"cover", display:"block",
                          gridRow: imgs.length >= 3 && j === 0 ? "1 / 3" : "auto",
                        }} onError={e=>e.target.style.display="none"}/>
                      ))}
                    </div>
                  ) : imgs.length === 1 ? (
                    <div style={{width:"38%",flexShrink:0,overflow:"hidden",position:"relative",minHeight:120}}>
                      <img src={imgs[0]} alt="" style={{width:"100%",height:"100%",objectFit:"cover",position:"absolute",inset:0}}
                        onError={e=>e.target.parentElement.style.display="none"}/>
                    </div>
                  ) : null}
                  {/* Content */}
                  <div style={{flex:1,padding:"14px 16px",display:"flex",flexDirection:"column",gap:4,minWidth:0}}>
                    {it.time && (
                      <span style={{fontSize:10,color:"#9a7d52",fontWeight:600,letterSpacing:".05em"}}>
                        {it.time}
                      </span>
                    )}
                    <p style={{fontSize:14,fontWeight:600,color:"#1a1814",margin:0,lineHeight:1.35}}>
                      {it.title || (en?"Untitled event":"Evento")}
                    </p>
                    {it.notes && (
                      <p style={{fontSize:12,color:"#7a7570",margin:0,lineHeight:1.55,whiteSpace:"pre-line"}}>
                        {renderMd(it.notes)}
                      </p>
                    )}
                    {it.location && (
                      <p style={{fontSize:11,color:"#9a9080",margin:0}}>📍 {it.location}</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Day nav */}
          {days.length > 1 && (
            <div style={{display:"flex",justifyContent:"space-between",marginTop:24,gap:8}}>
              {currentDay > 0 ? (
                <button onClick={()=>setCurrentDay(d=>d-1)} style={{flex:1,padding:"10px",background:"#fff",border:"1px solid #e5ddd3",borderRadius:12,fontSize:12,cursor:"pointer",color:"#7a7570"}}>
                  ← {days[currentDay-1].label}
                </button>
              ) : <div/>}
              {currentDay < days.length-1 && (
                <button onClick={()=>setCurrentDay(d=>d+1)} style={{flex:1,padding:"10px",background:"#1a1814",border:"none",borderRadius:12,fontSize:12,cursor:"pointer",color:"#fff",fontWeight:500}}>
                  {days[currentDay+1].label} →
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div style={{textAlign:"center",padding:"60px 20px",color:"#b0a090",fontSize:14}}>
          {en?"No itinerary days found.":"No hay días en el itinerario."}
        </div>
      )}
    </div>
  );
}

// ─── AUTH ─────────────────────────────────────────────────────────
function useAuth() {
  const [user, setUser] = useState(() => {
    try {
      const s = JSON.parse(localStorage.getItem("tt_auth2") || "null");
      if (!s || !s.email || Date.now() > s.exp) return null;
      return s;
    } catch { return null; }
  });

  const login = async (email, pin) => {
    const normalEmail = email.toLowerCase().trim();
    // Try Supabase first
    const { data, error } = await supabase.from("panel_users").select("email, data").eq("email", normalEmail).single();
    if (!error && data) {
      const ud = data.data || {};
      if (String(ud.pin) !== String(pin)) return { ok: false, error: "Credenciales incorrectas" };
      if (ud.active === "false" || ud.active === false) return { ok: false, error: "Cuenta inactiva. Contacta a un administrador." };
      const u = { email: normalEmail, name: ud.name || "", role: ud.role || "concierge", exp: Date.now() + 30 * 24 * 3600_000 };
      localStorage.setItem("tt_auth2", JSON.stringify(u));
      setUser(u);
      return { ok: true };
    }
    // Fallback to GAS during migration period (10s timeout)
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 10000);
      const res = await fetch(GAS_URL, { method:"POST", headers:{"Content-Type":"text/plain;charset=utf-8"}, body: JSON.stringify({ action:"loginUser", payload:{ email: normalEmail, pin } }), signal: ctrl.signal });
      clearTimeout(tid);
      const gd = await res.json();
      if (!gd.ok) return { ok: false, error: gd.error || "Credenciales incorrectas" };
      const u = { ...gd.user, exp: Date.now() + 30 * 24 * 3600_000 };
      localStorage.setItem("tt_auth2", JSON.stringify(u));
      setUser(u);
      return { ok: true };
    } catch { return { ok: false, error: "Credenciales incorrectas" }; }
  };

  const logout = () => { localStorage.removeItem("tt_auth2"); setUser(null); };
  return { user, login, logout };
}

// ─── LOGIN SCREEN ─────────────────────────────────────────────────
function LoginScreen({ onLogin }) {
  const [email, setEmail] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [forgotPin, setForgotPin] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  const handle = async (e) => {
    e.preventDefault();
    setError(""); setLoading(true);
    const res = await onLogin(email, pin);
    setLoading(false);
    if (!res.ok) { setError(res.error || "Credenciales incorrectas"); setPin(""); }
  };

  const handleForgot = async (e) => {
    e.preventDefault();
    if (!email) return;
    setLoading(true);
    const normalEmail = email.toLowerCase().trim();
    try {
      await supabase.from("pin_reset_requests").insert({ email: normalEmail, requested_at: new Date().toISOString() });
    } catch (_) {}
    // Notify admin via GAS email
    try {
      await fetch(GAS_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "sendPinResetNotification", payload: { userEmail: normalEmail } }),
      });
    } catch (_) {}
    setLoading(false);
    setResetSent(true);
  };

  return (
    <div style={{minHeight:"100vh",display:"flex",fontFamily:"'Jost',sans-serif"}}>
      {/* Marketing photo — left panel, hidden on small screens */}
      <div style={{flex:1,backgroundImage:"url('/hero.jpg')",backgroundSize:"cover",backgroundPosition:"center",display:"none"}}
        className="login-hero" />
      {/* Login form */}
      <div style={{width:"100%",maxWidth:420,display:"flex",alignItems:"center",justifyContent:"center",background:"#f7f4ef",padding:"32px 24px",boxSizing:"border-box"}}>
      <div style={{background:"#fff",borderRadius:16,padding:"40px 36px",boxShadow:"0 4px 24px rgba(0,0,0,.08)",width:"100%",maxWidth:340,textAlign:"center"}}>
        <img src="/logo.png" alt="Two Travel" style={{height:48,objectFit:"contain",marginBottom:24}} />
        <p style={{fontSize:11,color:"#9a7d52",letterSpacing:".12em",textTransform:"uppercase",marginBottom:32}}>Compass Concierge Software</p>
        {!forgotPin ? (
          <>
            <form onSubmit={handle} style={{display:"flex",flexDirection:"column",gap:12}}>
              <input
                type="email"
                value={email}
                onChange={e => { setEmail(e.target.value); setError(""); }}
                placeholder="tu@two.travel"
                autoFocus
                style={{width:"100%",border:"1px solid #e5ddd3",borderRadius:10,padding:"12px 16px",fontSize:13,outline:"none",fontFamily:"'Jost',sans-serif",boxSizing:"border-box"}}
              />
              <input
                type="password"
                inputMode="numeric"
                maxLength={8}
                value={pin}
                onChange={e => { setPin(e.target.value); setError(""); }}
                placeholder="PIN"
                style={{width:"100%",border:"1px solid #e5ddd3",borderRadius:10,padding:"12px 16px",fontSize:18,textAlign:"center",letterSpacing:".3em",outline:"none",fontFamily:"'Jost',sans-serif",boxSizing:"border-box"}}
              />
              {error && <p style={{color:"#e05c5c",fontSize:12,margin:0}}>{error}</p>}
              <button type="submit" disabled={loading || !email || !pin}
                style={{background:"#1a1814",color:"#fff",border:"none",borderRadius:10,padding:"13px",fontSize:13,letterSpacing:".06em",cursor:loading?"wait":"pointer",fontFamily:"'Jost',sans-serif",opacity:(!email||!pin)?0.5:1}}>
                {loading ? "Verificando…" : "Entrar"}
              </button>
            </form>
            <button type="button" onClick={() => setForgotPin(true)}
              style={{marginTop:16,fontSize:11,color:"#9a7d52",background:"none",border:"none",cursor:"pointer",textDecoration:"underline",fontFamily:"'Jost',sans-serif"}}>
              ¿Olvidaste tu PIN?
            </button>
          </>
        ) : resetSent ? (
          <div style={{textAlign:"center"}}>
            <p style={{fontSize:22,marginBottom:8}}>✉️</p>
            <p style={{fontSize:13,color:"#1a1814",marginBottom:8}}>Solicitud enviada</p>
            <p style={{fontSize:11,color:"#888",marginBottom:20}}>Un administrador restablecerá tu PIN pronto. Puedes escribir a <strong>caro@two.travel</strong> para seguimiento.</p>
            <button type="button" onClick={() => { setForgotPin(false); setResetSent(false); }}
              style={{fontSize:11,color:"#9a7d52",background:"none",border:"none",cursor:"pointer",textDecoration:"underline",fontFamily:"'Jost',sans-serif"}}>
              Volver al login
            </button>
          </div>
        ) : (
          <div style={{textAlign:"center"}}>
            <p style={{fontSize:13,color:"#1a1814",marginBottom:16}}>Ingresa tu email para solicitar el restablecimiento de tu PIN.</p>
            <form onSubmit={handleForgot} style={{display:"flex",flexDirection:"column",gap:12}}>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="tu@two.travel"
                autoFocus
                style={{width:"100%",border:"1px solid #e5ddd3",borderRadius:10,padding:"12px 16px",fontSize:13,outline:"none",fontFamily:"'Jost',sans-serif",boxSizing:"border-box"}}
              />
              <button type="submit" disabled={loading || !email}
                style={{background:"#1a1814",color:"#fff",border:"none",borderRadius:10,padding:"13px",fontSize:13,cursor:loading?"wait":"pointer",fontFamily:"'Jost',sans-serif",opacity:!email?0.5:1}}>
                {loading ? "Enviando…" : "Solicitar reset"}
              </button>
            </form>
            <button type="button" onClick={() => setForgotPin(false)}
              style={{marginTop:12,fontSize:11,color:"#9a7d52",background:"none",border:"none",cursor:"pointer",textDecoration:"underline",fontFamily:"'Jost',sans-serif"}}>
              Volver al login
            </button>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}

const SUPER_ADMINS = ["michel@two.travel","caro@two.travel","ray@two.travel","giulia@two.travel"];

function RegisterScreen() {
  const [email, setEmail]     = useState("");
  const [name, setName]       = useState("");
  const [lastName, setLastName] = useState("");
  const [pin, setPin]         = useState("");
  const [pin2, setPin2]       = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone]       = useState(false);
  const [error, setError]     = useState("");

  const handle = async (e) => {
    e.preventDefault(); setError("");
    if (!email.toLowerCase().endsWith("@two.travel")) { setError("Solo emails @two.travel"); return; }
    if (!name.trim()) { setError("Ingresa tu nombre"); return; }
    if (pin.length < 4) { setError("PIN mínimo 4 dígitos"); return; }
    if (pin !== pin2)   { setError("Los PINs no coinciden"); return; }
    setLoading(true);
    const normalEmail = email.toLowerCase().trim();
    const { error: existErr } = await supabase.from("panel_users").select("email").eq("email", normalEmail).single();
    if (!existErr) { setLoading(false); setError("Este email ya está registrado"); return; }
    const fullName = [name.trim(), lastName.trim()].filter(Boolean).join(" ");
    const { error } = await supabase.from("panel_users").insert({ email: normalEmail, data: { name: name.trim(), lastName: lastName.trim(), fullName, pin, role: "pending", active: "false" } });
    setLoading(false);
    if (error) { setError(error.message || "Error al registrar"); return; }
    setDone(true);
  };

  const inp = { width:"100%", border:"1px solid #e5ddd3", borderRadius:10, padding:"12px 16px", fontSize:14, outline:"none", fontFamily:"'Jost',sans-serif", boxSizing:"border-box" };

  return (
    <div style={{minHeight:"100vh",background:"#f7f4ef",display:"flex",alignItems:"center",justifyContent:"center",fontFamily:"'Jost',sans-serif"}}>
      <div style={{background:"#fff",borderRadius:16,padding:"40px 36px",boxShadow:"0 4px 24px rgba(0,0,0,.08)",width:340,textAlign:"center"}}>
        <p style={{fontFamily:"'Cormorant Garamond',serif",fontSize:24,fontWeight:500,color:"#1a1814",marginBottom:4}}>Two Travel</p>
        <p style={{fontSize:11,color:"#9a7d52",letterSpacing:".12em",textTransform:"uppercase",marginBottom:28}}>Crear cuenta</p>
        {done ? (
          <div style={{textAlign:"center"}}>
            <p style={{fontSize:32,marginBottom:12}}>✅</p>
            <p style={{fontSize:14,fontWeight:600,color:"#111",marginBottom:8}}>Solicitud enviada</p>
            <p style={{fontSize:12,color:"#6b7280",lineHeight:1.6}}>Le avisamos a los administradores. En cuanto aprueben tu acceso podrás entrar.</p>
            <a href="/?mode=dashboard" style={{display:"block",marginTop:20,fontSize:12,color:"#9a7d52"}}>← Ir al login</a>
          </div>
        ) : (
          <form onSubmit={handle} style={{display:"flex",flexDirection:"column",gap:12}}>
            <div style={{display:"flex",gap:8}}>
              <input value={name} onChange={e=>{setName(e.target.value);setError("");}}
                placeholder="Nombre *" autoFocus style={{...inp,flex:1}} />
              <input value={lastName} onChange={e=>{setLastName(e.target.value);setError("");}}
                placeholder="Apellido" style={{...inp,flex:1}} />
            </div>
            <input type="email" value={email} onChange={e=>{setEmail(e.target.value);setError("");}}
              placeholder="tu@two.travel" style={inp} />
            <input type="password" inputMode="numeric" maxLength={8} value={pin}
              onChange={e=>{setPin(e.target.value);setError("");}}
              placeholder="Elige un PIN" style={{...inp,textAlign:"center",letterSpacing:".3em",fontSize:18}} />
            <input type="password" inputMode="numeric" maxLength={8} value={pin2}
              onChange={e=>{setPin2(e.target.value);setError("");}}
              placeholder="Confirma el PIN" style={{...inp,textAlign:"center",letterSpacing:".3em",fontSize:18}} />
            {error && <p style={{color:"#e05c5c",fontSize:12,margin:0}}>{error}</p>}
            <button type="submit" disabled={loading||!email||!name||!pin||!pin2}
              style={{background:"#1a1814",color:"#fff",border:"none",borderRadius:10,padding:"13px",fontSize:13,cursor:"pointer",opacity:(!email||!name||!pin||!pin2)?0.5:1}}>
              {loading ? "Enviando…" : "Solicitar acceso"}
            </button>
            <a href="/?mode=dashboard" style={{fontSize:11,color:"#9ca3af"}}>Ya tengo cuenta → entrar</a>
          </form>
        )}
      </div>
    </div>
  );
}
function isSuperAdmin(user) { return user && SUPER_ADMINS.includes((user.email||"").toLowerCase()); }

// ─── CHANGE PIN ────────────────────────────────────────────────
function ChangePinScreen({ user, onDone }) {
  const [current, setCurrent] = useState("");
  const [next,    setNext]    = useState("");
  const [next2,   setNext2]   = useState("");
  const [error,   setError]   = useState("");
  const [loading, setLoading] = useState(false);
  const [done,    setDone]    = useState(false);

  const handle = async (e) => {
    e.preventDefault(); setError("");
    if (next.length < 4)   { setError("PIN mínimo 4 dígitos"); return; }
    if (next !== next2)    { setError("Los PINs no coinciden"); return; }
    setLoading(true);
    const { data: existing } = await supabase.from("panel_users").select("data").eq("email", user.email).single();
    const ud = existing?.data || {};
    if (String(ud.pin) !== String(current)) { setLoading(false); setError("PIN actual incorrecto"); return; }
    const merged = { ...ud, pin: next };
    const { error } = await supabase.from("panel_users").update({ data: merged }).eq("email", user.email);
    setLoading(false);
    if (error) { setError(error.message || "Error al guardar"); return; }
    setDone(true);
  };

  const inp = { width:"100%", border:"1px solid #e5ddd3", borderRadius:10, padding:"12px 16px", fontSize:18, textAlign:"center", letterSpacing:".3em", outline:"none", fontFamily:"'Jost',sans-serif", boxSizing:"border-box" };

  return (
    <div style={{minHeight:"100vh",background:"#f7f4ef",display:"flex",alignItems:"center",justifyContent:"center",fontFamily:"'Jost',sans-serif"}}>
      <div style={{background:"#fff",borderRadius:16,padding:"40px 36px",boxShadow:"0 4px 24px rgba(0,0,0,.08)",width:340,textAlign:"center"}}>
        <p style={{fontFamily:"'Cormorant Garamond',serif",fontSize:24,fontWeight:500,color:"#1a1814",marginBottom:4}}>Two Travel</p>
        <p style={{fontSize:11,color:"#9a7d52",letterSpacing:".12em",textTransform:"uppercase",marginBottom:28}}>Cambiar PIN</p>
        {done ? (
          <div>
            <p style={{fontSize:32,marginBottom:12}}>✅</p>
            <p style={{fontSize:14,fontWeight:600,color:"#111",marginBottom:8}}>PIN actualizado</p>
            <button onClick={onDone} style={{marginTop:16,background:"#1a1814",color:"#fff",border:"none",borderRadius:10,padding:"12px 24px",fontSize:13,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>
              Volver al portal
            </button>
          </div>
        ) : (
          <form onSubmit={handle} style={{display:"flex",flexDirection:"column",gap:12}}>
            <p style={{fontSize:12,color:"#6b7280",margin:"0 0 4px"}}>{user.email}</p>
            <input type="password" inputMode="numeric" maxLength={8} value={current}
              onChange={e=>{setCurrent(e.target.value);setError("");}}
              placeholder="PIN actual" autoFocus style={inp} />
            <input type="password" inputMode="numeric" maxLength={8} value={next}
              onChange={e=>{setNext(e.target.value);setError("");}}
              placeholder="PIN nuevo" style={inp} />
            <input type="password" inputMode="numeric" maxLength={8} value={next2}
              onChange={e=>{setNext2(e.target.value);setError("");}}
              placeholder="Confirma PIN nuevo" style={inp} />
            {error && <p style={{color:"#e05c5c",fontSize:12,margin:0}}>{error}</p>}
            <button type="submit" disabled={loading||!current||!next||!next2}
              style={{background:"#1a1814",color:"#fff",border:"none",borderRadius:10,padding:"13px",fontSize:13,cursor:"pointer",opacity:(!current||!next||!next2)?0.5:1,fontFamily:"'Jost',sans-serif"}}>
              {loading ? "Guardando…" : "Cambiar PIN"}
            </button>
            <button type="button" onClick={onDone} style={{background:"none",border:"none",color:"#9ca3af",fontSize:11,cursor:"pointer"}}>Cancelar</button>
          </form>
        )}
      </div>
    </div>
  );
}

// ─── FINANCE LANDING ──────────────────────────────────────────────
function FinanceLanding({ user, onLogout }) {
  const sections = [
    {
      group: "Pagos & Cobros",
      items: [
        { icon:"💳", label:"Pagos Colombia", desc:"Facturas, comprobantes y solicitudes CO", href:"/pagos.html", live:true },
        { icon:"🇲🇽", label:"Pagos México",   desc:"Solicitudes y seguimiento de pagos MX", href:"/pagos.html?country=mx", live:true },
        { icon:"🤝", label:"Comisiones proveedores", desc:"Cobros pendientes, vencidos y pagados", href:"/comisiones.html", live:true },
      ],
    },
    {
      group: "Control Financiero",
      items: [
        { icon:"🏠", label:"Gastos Fijos",            desc:"Control mensual de gastos fijos por propiedad", href:"/?mode=gastos-fijos", live:true },
        { icon:"📊", label:"Cash Flow",            desc:"Tablero semanal y mensual de flujo de caja", href:"/?mode=f-cashflow",    live:false },
        { icon:"🏦", label:"Movimientos Bancarios", desc:"Entradas y salidas Colombia · México",       href:"/?mode=f-movimientos", live:false },
        { icon:"🔍", label:"Conciliaciones",        desc:"Control de conciliaciones bancarias",        href:null,                   live:false },
      ],
    },
    {
      group: "Logística",
      items: [
        { icon:"📈", label:"Board de Reservas", desc:"Ingresos esperados, comisiones y estado de reservas", href:"/?mode=f-reservaciones", live:true },
        { icon:"🤝", label:"Check-In & Concierge",   desc:"Servicios de check-in y concierge con margen", href:"/?mode=f-checkin",   live:true },
        { icon:"🚗", label:"Transporte",              desc:"Transfers y logística de transporte con margen", href:"/?mode=f-transporte", live:true },
        { icon:"💰", label:"Estimados",               desc:"Herramienta de cotizaciones para ventas",   href:"/estimates.html",        live:true },
        { icon:"✅", label:"Cierre Mensual",          desc:"Checklist de cierre por mes",               href:"/?mode=f-cierre",        live:false },
        { icon:"🏢", label:"Pagos a Proveedores",     desc:"Solicitudes de pago · Lotes Payana · Aprobaciones", href:"/?mode=f-proveedores", live:true },
        { icon:"📅", label:"Calendario de Trabajo",   desc:"Agenda financiera del equipo",              href:null,                     live:false },
        { icon:"📥", label:"Templates",               desc:"Payana · QuickBooks Bills · Estimates",     href:"/?mode=f-templates",     live:false },
      ],
    },
  ];

  const card = (item) => {
    const base = {
      display:"flex", alignItems:"flex-start", gap:14,
      padding:"14px 16px", borderRadius:10, textDecoration:"none", color:"#1a1814",
    };
    if (!item.live) {
      return (
        <div key={item.label} style={{ ...base, background:"#f0ece4", border:"1px solid rgba(26,24,20,.06)", opacity:.6 }}>
          <span style={{ fontSize:20, flexShrink:0 }}>{item.icon}</span>
          <div>
            <div style={{ fontWeight:600, fontSize:13, marginBottom:2 }}>{item.label}</div>
            <div style={{ fontSize:11, color:"#7a7570", marginBottom:6, lineHeight:1.4 }}>{item.desc}</div>
            <span style={{ fontSize:9, background:"#d1c4b0", color:"#6b5d45", padding:"2px 7px", borderRadius:8, letterSpacing:".05em" }}>PRÓXIMAMENTE</span>
          </div>
        </div>
      );
    }
    return (
      <a key={item.label} href={item.href} style={{ ...base, background:"#fff", border:"1px solid rgba(26,24,20,.09)", transition:"box-shadow .15s" }}
        onMouseEnter={e => e.currentTarget.style.boxShadow="0 2px 12px rgba(0,0,0,.08)"}
        onMouseLeave={e => e.currentTarget.style.boxShadow="none"}>
        <span style={{ fontSize:20, flexShrink:0 }}>{item.icon}</span>
        <div>
          <div style={{ fontWeight:600, fontSize:13, marginBottom:2 }}>{item.label}</div>
          <div style={{ fontSize:11, color:"#7a7570", lineHeight:1.4 }}>{item.desc}</div>
        </div>
      </a>
    );
  };

  return (
    <div style={{ minHeight:"100vh", background:"#f7f4ef", padding:"40px 24px" }}>
      <div style={{ maxWidth:680, margin:"0 auto" }}>
        <div style={{ fontSize:10, letterSpacing:".15em", textTransform:"uppercase", color:"#9a7d52", marginBottom:6 }}>Two Travel · Finanzas</div>
        <h1 style={{ fontFamily:"Georgia,serif", fontSize:26, fontWeight:500, color:"#1a1814", marginBottom:4 }}>Bienvenida, {user?.name?.split(" ")[0] || "Claudia"}</h1>
        <p style={{ fontSize:13, color:"#7a7570", marginBottom:36 }}>Panel de control financiero y operaciones.</p>

        <div style={{ display:"flex", flexDirection:"column", gap:24 }}>
          {sections.map(s => (
            <div key={s.group}>
              <div style={{ fontSize:10, fontWeight:700, color:"#9a7d52", letterSpacing:".12em", textTransform:"uppercase", marginBottom:10 }}>{s.group}</div>
              <div style={{ display:"grid", gridTemplateColumns: s.items.length >= 3 ? "repeat(3,1fr)" : `repeat(${s.items.length},1fr)`, gap:10 }}>
                {s.items.map(card)}
              </div>
            </div>
          ))}
        </div>

        <button onClick={onLogout} style={{ marginTop:40, fontSize:11, color:"#aaa9a5", background:"none", border:"none", cursor:"pointer", letterSpacing:".04em" }}>
          Cerrar sesión
        </button>
      </div>
    </div>
  );
}

// ─── USER MANAGEMENT (super admin only) ───────────────────────────
function UserManagement({ currentUser, onBack }) {
  const [users, setUsers]   = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving]   = useState({});
  const [showAdd, setShowAdd] = useState(false);
  const [newUser, setNewUser] = useState({ email:"", name:"", lastName:"", pin:"", role:"concierge" });
  const [addError, setAddError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(null);

  const load = async () => {
    setLoading(true); setLoadError("");
    const { data, error } = await supabase.from("panel_users").select("email, data").order("email");
    if (error) { setLoadError(error.message || "Error cargando usuarios"); }
    else { setUsers((data || []).map(row => ({ email: row.email, ...(row.data || {}) }))); }
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const update = async (email, field, value) => {
    setSaving(s => ({ ...s, [email+field]: true }));
    const { data: existing } = await supabase.from("panel_users").select("data").eq("email", email).single();
    const merged = { ...(existing?.data || {}), [field]: value };
    await supabase.from("panel_users").update({ data: merged }).eq("email", email);
    setSaving(s => ({ ...s, [email+field]: false }));
    setUsers(us => us.map(u => u.email === email ? { ...u, [field]: value } : u));
  };

  const addUser = async (e) => {
    e.preventDefault(); setAddError("");
    if (!newUser.email || !newUser.name || !newUser.pin) { setAddError("Completa todos los campos"); return; }
    const email = newUser.email.toLowerCase();
    const fullName = [newUser.name, newUser.lastName].filter(Boolean).join(" ");
    const { error } = await supabase.from("panel_users").upsert({ email, data: { name: newUser.name, lastName: newUser.lastName, fullName, pin: newUser.pin, role: newUser.role, active: "true" } });
    if (error) { setAddError(error.message || "Error"); return; }
    setShowAdd(false); setNewUser({ email:"", name:"", lastName:"", pin:"", role:"concierge" }); load();
  };

  const deleteUser = async (email) => {
    const { error } = await supabase.from("panel_users").delete().eq("email", email);
    if (error) {
      alert("Error al eliminar usuario: " + error.message);
      return;
    }
    setConfirmDelete(null);
    // Reload from DB to confirm deletion persisted
    const { data } = await supabase.from("panel_users").select("email, data").order("email");
    if (data) setUsers(data.map(row => ({ email: row.email, ...(row.data || {}) })));
  };

  return (
    <div style={{minHeight:"100vh",background:"#f7f4ef",fontFamily:"'Jost',sans-serif"}}>
      <div style={{background:"#fff",borderBottom:"1px solid #e5e7eb",padding:"14px 24px",display:"flex",alignItems:"center",justifyContent:"space-between"}}>
        <div style={{display:"flex",alignItems:"center",gap:12}}>
          <button onClick={onBack} style={{background:"none",border:"none",cursor:"pointer",fontSize:13,color:"#6b7280"}}>← Volver</button>
          <span style={{fontSize:14,fontWeight:600,color:"#111"}}>Gestión de usuarios</span>
        </div>
        <button onClick={() => setShowAdd(v => !v)}
          style={{background:"#111",color:"#fff",border:"none",borderRadius:8,padding:"8px 16px",fontSize:12,cursor:"pointer",fontWeight:500}}>
          + Agregar usuario
        </button>
      </div>

      <div style={{maxWidth:900,margin:"24px auto",padding:"0 24px"}}>
        {showAdd && (
          <form onSubmit={addUser} style={{background:"#fff",border:"1px solid #e5e7eb",borderRadius:12,padding:20,marginBottom:20,display:"flex",flexWrap:"wrap",gap:10,alignItems:"flex-end"}}>
            <input placeholder="Nombre *" value={newUser.name} onChange={e=>setNewUser(u=>({...u,name:e.target.value}))}
              style={{flex:1,minWidth:120,border:"1px solid #e5e7eb",borderRadius:8,padding:"8px 12px",fontSize:12}} />
            <input placeholder="Apellido" value={newUser.lastName} onChange={e=>setNewUser(u=>({...u,lastName:e.target.value}))}
              style={{flex:1,minWidth:120,border:"1px solid #e5e7eb",borderRadius:8,padding:"8px 12px",fontSize:12}} />
            <input placeholder="email@two.travel" value={newUser.email} onChange={e=>setNewUser(u=>({...u,email:e.target.value}))}
              style={{flex:2,minWidth:180,border:"1px solid #e5e7eb",borderRadius:8,padding:"8px 12px",fontSize:12}} />
            <input placeholder="PIN" maxLength={8} value={newUser.pin} onChange={e=>setNewUser(u=>({...u,pin:e.target.value}))}
              style={{width:80,border:"1px solid #e5e7eb",borderRadius:8,padding:"8px 12px",fontSize:12}} />
            <select value={newUser.role} onChange={e=>setNewUser(u=>({...u,role:e.target.value}))}
              style={{border:"1px solid #e5e7eb",borderRadius:8,padding:"8px 12px",fontSize:12}}>
              {Object.keys(ROLE_META).map(r => <option key={r} value={r}>{ROLE_META[r].label}</option>)}
            </select>
            {addError && <span style={{fontSize:11,color:"#e05c5c",width:"100%"}}>{addError}</span>}
            <button type="submit" style={{background:"#111",color:"#fff",border:"none",borderRadius:8,padding:"8px 16px",fontSize:12,cursor:"pointer"}}>Guardar</button>
          </form>
        )}

        {/* Pending approvals */}
        {!loading && users.filter(u => u.role === "pending").length > 0 && (
          <div style={{background:"#fffbeb",border:"1px solid #fcd34d",borderRadius:12,padding:16,marginBottom:16}}>
            <p style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".08em",color:"#92400e",marginBottom:10}}>⏳ Solicitudes pendientes</p>
            {users.filter(u => u.role === "pending").map(u => (
              <div key={u.email} style={{display:"flex",alignItems:"center",justifyContent:"space-between",background:"#fff",borderRadius:8,padding:"10px 14px",marginBottom:6,border:"1px solid #fde68a"}}>
                <div>
                  <span style={{fontWeight:600,fontSize:13,color:"#111"}}>{u.email}</span>
                  <span style={{fontSize:11,color:"#9ca3af",marginLeft:8}}>solicita acceso</span>
                </div>
                <div style={{display:"flex",gap:6}}>
                  {Object.entries(ROLE_META).filter(([r])=>r!=="pending").map(([role,meta]) => (
                    <button key={role} onClick={() => { update(u.email,"role",role); update(u.email,"active","true"); }}
                      style={{fontSize:10,padding:"4px 10px",borderRadius:99,border:`${role==="concierge"?"2px":"1px"} solid ${meta.border}`,cursor:"pointer",fontWeight:600,background:meta.bg,color:meta.color,boxShadow:role==="concierge"?"0 0 0 2px #bfdbfe":undefined}}>
                      {role==="concierge" ? "✓ "+meta.label : meta.label}
                    </button>
                  ))}
                  <button onClick={() => update(u.email,"active","false")}
                    style={{fontSize:10,padding:"4px 10px",borderRadius:99,border:"1px solid #fca5a5",cursor:"pointer",fontWeight:600,background:"#fee2e2",color:"#b91c1c"}}>
                    Rechazar
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {confirmDelete && (
          <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,.4)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:9999}}>
            <div style={{background:"#fff",borderRadius:12,padding:24,maxWidth:340,width:"90%",boxShadow:"0 8px 32px rgba(0,0,0,.2)"}}>
              <p style={{fontSize:14,fontWeight:600,color:"#111",marginBottom:8}}>¿Eliminar usuario?</p>
              <p style={{fontSize:12,color:"#6b7280",marginBottom:20}}>{confirmDelete} será eliminado permanentemente del panel.</p>
              <div style={{display:"flex",gap:8,justifyContent:"flex-end"}}>
                <button onClick={() => setConfirmDelete(null)} style={{fontSize:12,padding:"8px 16px",borderRadius:8,border:"1px solid #e5e7eb",cursor:"pointer",background:"#fff"}}>Cancelar</button>
                <button onClick={() => deleteUser(confirmDelete)} style={{fontSize:12,padding:"8px 16px",borderRadius:8,border:"none",cursor:"pointer",background:"#b91c1c",color:"#fff",fontWeight:600}}>Eliminar</button>
              </div>
            </div>
          </div>
        )}

        {loadError && <p style={{color:"#b91c1c",fontSize:13,textAlign:"center",padding:16,background:"#fee2e2",borderRadius:8,marginBottom:12}}>{loadError}</p>}
        {loading ? <p style={{color:"#9ca3af",fontSize:13,textAlign:"center",padding:32}}>Cargando usuarios…</p> : (
          <div style={{background:"#fff",border:"1px solid #e5e7eb",borderRadius:12,overflow:"hidden"}}>
            <table style={{width:"100%",borderCollapse:"collapse"}}>
              <thead>
                <tr style={{background:"#f9fafb"}}>
                  {["Nombre Completo","Email","Rol","PIN","Activo",""].map(h => (
                    <th key={h} style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".08em",color:"#6b7280",padding:"10px 16px",textAlign:"left",borderBottom:"1px solid #e5e7eb"}}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {users.length === 0 && !loadError && (
                  <tr><td colSpan={6} style={{padding:32,textAlign:"center",color:"#9ca3af",fontSize:13}}>No hay usuarios. Agrega el primero con el botón de arriba.</td></tr>
                )}
                {users.map((u, i) => (
                  <tr key={u.email} style={{background:i%2===0?"#fff":"#fafafa",opacity:u.active==="false"||u.active===false?0.45:1}}>
                    <td style={{padding:"10px 16px",fontSize:13}}>
                      <input
                        defaultValue={u.fullName || [u.name, u.lastName].filter(Boolean).join(" ") || u.name || ""}
                        placeholder={u.email}
                        onBlur={e => {
                          const v = e.target.value.trim();
                          if (v !== (u.fullName || [u.name, u.lastName].filter(Boolean).join(" ") || u.name || "")) {
                            const parts = v.split(" ");
                            const fn = parts.slice(0, 1).join(" ");
                            const ln = parts.slice(1).join(" ");
                            update(u.email, "name", fn);
                            if (ln) update(u.email, "lastName", ln);
                            update(u.email, "fullName", v);
                          }
                        }}
                        style={{border:"none",background:"transparent",fontWeight:500,color:u.fullName||u.name?"#111":"#9ca3af",fontSize:13,width:"100%",fontFamily:"inherit",fontStyle:u.fullName||u.name?"normal":"italic"}}
                      />
                    </td>
                    <td style={{padding:"10px 16px",fontSize:12,color:"#6b7280"}}>{u.email}</td>
                    <td style={{padding:"10px 16px"}}>
                      <div style={{display:"flex",gap:4,flexWrap:"wrap"}}>
                        {Object.entries(ROLE_META).map(([role, meta]) => (
                          <button key={role} onClick={() => update(u.email, "role", role)}
                            disabled={saving[u.email+"role"]}
                            style={{fontSize:10,padding:"3px 8px",borderRadius:99,border:`1px solid ${meta.border}`,cursor:"pointer",fontWeight:600,
                              background: u.role===role ? meta.bg : "#fff",
                              color: u.role===role ? meta.color : meta.bg,
                              transition:"all .12s"}}>
                            {meta.label}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td style={{padding:"10px 16px"}}>
                      <input type="text" defaultValue={u.pin} maxLength={8}
                        onBlur={e => { if (e.target.value !== u.pin) update(u.email, "pin", e.target.value); }}
                        style={{width:70,border:"1px solid #e5e7eb",borderRadius:6,padding:"4px 8px",fontSize:12,fontFamily:"monospace"}} />
                    </td>
                    <td style={{padding:"10px 16px"}}>
                      <button onClick={() => update(u.email, "active", u.active===false||u.active==="false" ? "true" : "false")}
                        style={{fontSize:11,padding:"3px 10px",borderRadius:99,border:"1px solid",cursor:"pointer",fontWeight:500,
                          background: u.active===false||u.active==="false" ? "#fee2e2" : "#f0fdf4",
                          color: u.active===false||u.active==="false" ? "#b91c1c" : "#166534",
                          borderColor: u.active===false||u.active==="false" ? "#fca5a5" : "#86efac"}}>
                        {u.active===false||u.active==="false" ? "Inactivo" : "Activo"}
                      </button>
                    </td>
                    <td style={{padding:"10px 16px"}}>
                      <button onClick={() => setConfirmDelete(u.email)}
                        style={{fontSize:11,padding:"3px 8px",borderRadius:6,border:"1px solid #fca5a5",cursor:"pointer",background:"#fff",color:"#b91c1c"}}>
                        🗑
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── APP ──────────────────────────────────────────────────────────
function App() {
  const params    = new URLSearchParams(window.location.search);
  const mode      = params.get("mode");
  const kickoffId = params.get("kickoffId") || "";
  const { user, login, logout } = useAuth();

  const S = ({ children }) => <Suspense fallback={<PageLoader />}>{children}</Suspense>;

  // Public routes — no auth needed
  if (mode === "catalog" || mode === "questionnaire") {
    if (!kickoffId) return <WelcomeCatalogPage mode={mode} />;
    return <S><TwoTravelCatalog /></S>;
  }
  if (mode === "drinks")    return <DrinksCatalog />;
  if (mode === "groceries") return <GroceryCatalog />;
  if (mode === "breakfast") return <BreakfastCatalog />;
  if (mode === "checkin")        return <CheckinForm />;
  if (mode === "client-checkin") return <S><ClientCheckinPanel /></S>;
  if (mode === "itinerary") return <S><ErrorBoundary><ItineraryPrintView /></ErrorBoundary></S>;
  if (mode === "trip")      return <ItineraryCatalog />;
  if (mode === "bodas-cliente") return <S><BodaPublicView /></S>;
  if (mode === "bodas-rsvp")   return <S><BodaRsvpPage /></S>;
  if (mode === "book") {
    const params = new URLSearchParams(window.location.search);
    return <S><BookingPageLazy
      conciergeEmail={params.get("c") || ""}
      conciergeName={params.get("cn") || "Your Concierge"}
      kickoffId={params.get("k") || ""}
      guestName={params.get("g") || ""}
      lang={params.get("lang") || "en"}
    /></S>;
  }
  if (mode === "register")  return <RegisterScreen />;
  if (mode === "pin") {
    if (!user) return <LoginScreen onLogin={login} />;
    return <ChangePinScreen user={user} onDone={() => { window.location.href = "/?mode=dashboard"; }} />;
  }
  if (!mode) {
    if (kickoffId) return <FeedbackForm kickoffId={kickoffId} />;
    window.location.replace("/menu.html");
    return null;
  }

  // Protected routes
  if (PROTECTED_MODES.has(mode)) {
    if (!user) return <LoginScreen onLogin={login} />;
    const allowed = ROLE_ACCESS[user.role] || [];
    if (!allowed.includes(mode)) {
      // Redirect to their default landing
      const def = allowed[0];
      if (def) { window.location.href = `/?mode=${def}`; return null; }
      return <div style={{padding:40,textAlign:"center",color:"#6b7280"}}>Sin acceso.</div>;
    }

    if (mode === "users") {
      if (!isSuperAdmin(user)) return <div style={{padding:40,textAlign:"center",color:"#6b7280"}}>Sin acceso.</div>;
      return <UserManagement currentUser={user} onBack={() => window.history.back()} />;
    }
    if (mode === "pagos")           return <FinanceLanding user={user} onLogout={logout} />;
    if (mode === "f-cashflow")      return <S><ErrorBoundary><FinanceCashFlow /></ErrorBoundary></S>;
    if (mode === "f-movimientos")   return <S><ErrorBoundary><FinanceMovimientos /></ErrorBoundary></S>;
    if (mode === "f-reservaciones") return <S><ErrorBoundary><FinanceReservaciones currentUser={user} /></ErrorBoundary></S>;
    if (mode === "f-cierre")        return <S><ErrorBoundary><FinanceCierre /></ErrorBoundary></S>;
    if (mode === "f-templates")     return <S><ErrorBoundary><FinanceTemplates /></ErrorBoundary></S>;
    if (mode === "f-proveedores")   return <S><ErrorBoundary><FinancePagosProveedores /></ErrorBoundary></S>;
    if (mode === "f-checkin")       return <S><ErrorBoundary><FinanceCheckin /></ErrorBoundary></S>;
    if (mode === "f-transporte")    return <S><ErrorBoundary><FinanceTransporte /></ErrorBoundary></S>;
    if (mode === "concierge")        return <S><ErrorBoundary><ConciergePanel onLogout={logout} currentUser={user} /></ErrorBoundary></S>;
    if (mode === "clientes-checkin") return <S><ErrorBoundary><ConciergePanel onLogout={logout} currentUser={user} panelMode="clientes-checkin" /></ErrorBoundary></S>;
    if (mode === "clientes-bodas")   return <S><ErrorBoundary><ConciergePanel onLogout={logout} currentUser={user} panelMode="clientes-bodas" /></ErrorBoundary></S>;
    if (mode === "bodas")             return <S><ErrorBoundary><BodaPanel currentUser={user} onLogout={logout} /></ErrorBoundary></S>;
    if (mode === "bodas-mesas")       return <S><ErrorBoundary><BodaPanel currentUser={user} onLogout={logout} initialBodaId={params.get("id")||""} initialTab="mesas" /></ErrorBoundary></S>;
    if (mode === "tareas-bodas")      return <S><ErrorBoundary><TareasPanel currentUser={user} onLogout={logout} /></ErrorBoundary></S>;
    if (mode === "bodas-directorio")  return <S><ErrorBoundary><DirectorioBodas currentUser={user} onLogout={logout} /></ErrorBoundary></S>;
    if (mode === "soporte")   return <ErrorBoundary><SoportePage /></ErrorBoundary>;
    if (mode === "soporte-dashboard") return <ErrorBoundary><SoporteDashboard /></ErrorBoundary>;
    if (mode === "tickets")       return <S><ErrorBoundary><TicketsPage currentUser={user} /></ErrorBoundary></S>;
    if (mode === "gastos-fijos")  return <S><ErrorBoundary><GastosFijosPage currentUser={user} /></ErrorBoundary></S>;
    if (mode === "tasks")     return <ErrorBoundary><TaskTracker currentUser={user} /></ErrorBoundary>;
    if (mode === "reuniones") return <S><ErrorBoundary><ReunionesPage currentUser={user} initialKickoffId={params.get("kickoffId") || ""} /></ErrorBoundary></S>;
    if (mode === "dashboard" || mode === "kpi") return <ErrorBoundary><UnifiedDashboard currentUser={user} onLogout={logout} kpiOnly={mode === "kpi"} /></ErrorBoundary>;
  }

  return <FeedbackForm kickoffId={kickoffId} />;
}

export default App;