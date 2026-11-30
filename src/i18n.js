/**
 * Two Travel — sistema de traducciones EN/ES.
 * Uso: import { t } from "./i18n"; → t("key", lang)
 * lang viene siempre del kickoff ("en" | "es"); no hay toggle global.
 */

export const T = {
  /* ── Acciones generales ── */
  save:              { es: "Guardar",           en: "Save" },
  saving:            { es: "Guardando…",        en: "Saving…" },
  saved:             { es: "✓ Guardado",        en: "✓ Saved" },
  cancel:            { es: "Cancelar",          en: "Cancel" },
  close:             { es: "Cerrar",            en: "Close" },
  delete:            { es: "Eliminar",          en: "Delete" },
  deleting:          { es: "Eliminando…",       en: "Deleting…" },
  add:               { es: "Agregar",           en: "Add" },
  edit:              { es: "Editar",            en: "Edit" },
  copy:              { es: "Copiar",            en: "Copy" },
  send:              { es: "Enviar",            en: "Send" },
  search:            { es: "Buscar",            en: "Search" },
  create:            { es: "Crear",             en: "Create" },
  view:              { es: "Ver",               en: "View" },
  apply:             { es: "Aplicar",           en: "Apply" },
  load:              { es: "Cargar",            en: "Load" },
  download:          { es: "Descargar",         en: "Download" },
  confirm:           { es: "Confirmar",         en: "Confirm" },
  accept:            { es: "Aceptar",           en: "Accept" },
  reject:            { es: "Rechazar",          en: "Reject" },
  update:            { es: "Actualizar",        en: "Update" },
  done:              { es: "Listo",             en: "Done" },
  new:               { es: "Nuevo",             en: "New" },
  export:            { es: "Exportar",          en: "Export" },
  import:            { es: "Importar",          en: "Import" },
  preview:           { es: "Vista previa",      en: "Preview" },
  print:             { es: "Imprimir",          en: "Print" },
  refresh:           { es: "Refrescar",         en: "Refresh" },
  refreshing:        { es: "Actualizando…",     en: "Refreshing…" },
  copy_msg:          { es: "Copiar mensaje",    en: "Copy message" },
  copy_link:         { es: "Copiar solo el link", en: "Copy link only" },
  open_link:         { es: "Abrir link",        en: "Open link" },
  export_reserves:   { es: "📤 Exportar reservas", en: "📤 Export reservations" },

  /* ── Estados / status ── */
  status_new:              { es: "Nuevo",                   en: "New" },
  status_active:           { es: "Activo",                  en: "Active" },
  status_client_submitted: { es: "Cliente llenó selección", en: "Client submitted" },
  status_concierge_editing:{ es: "Concierge editando",      en: "Concierge editing" },
  status_sent_to_preview:  { es: "Enviado a preview",       en: "Sent to preview" },
  status_sent_to_travify:  { es: "Enviado a contabilidad",  en: "Sent to accounting" },
  status_feedback_submitted:{ es: "Cliente llenó feedback", en: "Feedback submitted" },
  status_done:             { es: "Cerrado",                 en: "Closed" },
  status_pending:          { es: "Pendiente",               en: "Pending" },

  /* ── Secciones del EditDrawer ── */
  section_client:       { es: "👤 Datos del cliente",             en: "👤 Client info" },
  section_cover:        { es: "🖼️ Portada del itinerario",        en: "🖼️ Itinerary cover" },
  section_selections:   { es: "🗂️ Selecciones del grupo",         en: "🗂️ Group selections" },
  section_itinerary:    { es: "📅 Itinerario",                    en: "📅 Itinerary" },
  section_flights:      { es: "✈️ Llegadas y salidas del grupo",  en: "✈️ Group arrivals & departures" },
  section_operations:   { es: "⛵ Operación — Bote & Muelle",     en: "⛵ Operations — Boat & Dock" },
  section_kpis:         { es: "📊 KPIs",                         en: "📊 KPIs" },
  section_notes:        { es: "📝 Notas internas",                en: "📝 Internal notes" },
  section_bot:          { es: "🤖 Bot Asistente WA",             en: "🤖 WA Assistant Bot" },
  section_billing:      { es: "💰 Facturación · KPI 5",          en: "💰 Billing · KPI 5" },
  section_ratings:      { es: "⭐ Calificaciones por ciudad",     en: "⭐ City ratings" },
  section_recs:         { es: "📍 Recomendaciones",              en: "📍 Recommendations" },

  /* ── Campo labels en EditDrawer ── */
  field_guest:          { es: "Huésped",                   en: "Guest" },
  field_trip:           { es: "Viaje",                     en: "Trip" },
  field_client_lang:    { es: "Idioma del cliente",        en: "Client language" },
  field_price_tier:     { es: "Tier de precios",           en: "Pricing tier" },
  field_contact:        { es: "Contacto",                  en: "Contact" },
  field_email:          { es: "Email del cliente",         en: "Client email" },
  field_concierge:      { es: "Concierge(s) asignado(s)",  en: "Assigned concierge(s)" },
  field_status:         { es: "Estado",                    en: "Status" },
  field_city:           { es: "Ciudad",                    en: "City" },
  field_check_in:       { es: "Check-in",                  en: "Check-in" },
  field_check_out:      { es: "Check-out",                 en: "Check-out" },
  field_dates:          { es: "Fechas del viaje",          en: "Trip dates" },
  field_arrival:        { es: "Llegada",                   en: "Arrival" },
  field_departure:      { es: "Salida",                    en: "Departure" },
  field_accommodation:  { es: "Alojamiento",               en: "Accommodation" },
  field_address:        { es: "Dirección",                 en: "Address" },
  field_guests:         { es: "Huéspedes",                 en: "Guests" },
  field_destination:    { es: "Destino",                   en: "Destination" },
  field_whatsapp:       { es: "Tu WhatsApp",               en: "Your WhatsApp" },
  field_notes:          { es: "Notas",                     en: "Notes" },
  field_internal_notes: { es: "Notas internas",            en: "Internal notes" },
  field_concierge_title:{ es: "Título del concierge",      en: "Concierge title" },

  /* ── Placeholders ── */
  ph_guest:             { es: "Nombre del huésped",        en: "Guest name" },
  ph_trip:              { es: "Nombre del viaje",          en: "Trip name" },
  ph_contact:           { es: "WhatsApp o email",          en: "WhatsApp or email" },
  ph_email:             { es: "cliente@email.com",         en: "client@email.com" },
  ph_search_guest:      { es: "Buscar por huésped, viaje, ID…", en: "Search by guest, trip, ID…" },

  /* ── Mensajes de feedback / estado ── */
  msg_saving:           { es: "Guardando…",                en: "Saving…" },
  msg_saved:            { es: "Cambios guardados",         en: "Changes saved" },
  msg_error_saving:     { es: "Error al guardar",          en: "Error saving" },
  msg_client_created:   { es: "Cliente creado",            en: "Client created" },
  msg_ready_to_send:    { es: "Mensaje listo para enviar", en: "Ready-to-send message" },
  msg_no_results:       { es: "Sin resultados",            en: "No results" },
  msg_loading:          { es: "Cargando…",                 en: "Loading…" },
  msg_empty_itinerary:  { es: "No hay actividades aún",   en: "No activities yet" },

  /* ── Itinerary / PDF strings ── */
  itinerary:            { es: "Itinerario",                en: "Itinerary" },
  itinerary_title:      { es: "Itinerario de Concierge",  en: "Concierge Itinerary" },
  concierge_notes:      { es: "NOTAS DE TU CONCIERGE",    en: "FROM YOUR CONCIERGE" },
  pre_checkin_form:     { es: "Formulario de Pre Check-in",en: "Pre Check-in Form" },
  drink_order:          { es: "Pedido de Bebidas",         en: "Drink Order" },
  groceries_order:      { es: "Pedido de Mercado",         en: "Groceries Order" },
  breakfast_order:      { es: "Pedido de Desayuno",        en: "Breakfast Order" },
  welcome_guide:        { es: "Guia de Bienvenida Two Travel:", en: "Two Travel Welcome Guide:" },

  /* ── Portal / tabla principal ── */
  portal_subtitle:      { es: "Kickoffs, itinerarios, PDFs y catálogo de servicios", en: "Kickoffs, itineraries, PDFs and service catalog" },
  col_guest:            { es: "Huésped",    en: "Guest" },
  col_trip:             { es: "Viaje",      en: "Trip" },
  col_tier:             { es: "Tier",       en: "Tier" },
  col_contact:          { es: "Contacto",   en: "Contact" },
  col_created:          { es: "Creado",     en: "Created" },
  col_concierge:        { es: "Concierge",  en: "Concierge" },
  col_city:             { es: "Ciudad",     en: "City" },
  col_status:           { es: "Estado",     en: "Status" },
  col_meetings:         { es: "Reuniones",  en: "Meetings" },
  col_flights:          { es: "Vuelos",     en: "Flights" },
  col_notes:            { es: "Notas",      en: "Notes" },
  col_actions:          { es: "Acciones",   en: "Actions" },
  col_all:              { es: "Todos",      en: "All" },
  col_link_catalog:     { es: "Link catálogo",  en: "Catalog link" },
  col_link_feedback:    { es: "Link feedback",  en: "Feedback link" },

  /* ── PresetMessages ── */
  preset_kickoff:       { es: "Kick-off Call",         en: "Kick-off Call" },
  preset_followup:      { es: "Reunión seguimiento",   en: "Follow-up Meeting" },
  preset_catalog:       { es: "Catálogo",              en: "Catalog" },
  preset_questionnaire: { es: "Cuestionario + Catálogo", en: "Questionnaire + Catalog" },
  preset_drinks:        { es: "Bebidas",               en: "Drink Order" },
  preset_breakfast:     { es: "Desayuno",              en: "Breakfast" },
  preset_groceries:     { es: "Mercado",               en: "Groceries" },
  preset_precheckin:    { es: "Pre Check-in",          en: "Pre Check-in" },

  /* ── Viajes / personas ── */
  person_singular:      { es: "persona",   en: "person" },
  person_plural:        { es: "personas",  en: "people" },
  traveler:             { es: "viajero",   en: "traveler" },
  client_view:          { es: "Vista del cliente", en: "Client view" },
  edit_itinerary:       { es: "Editar itinerario", en: "Edit itinerary" },

  /* ── Billing / facturas ── */
  billing_send_pdf:     { es: "Enviar PDF por Slack",   en: "Send PDF via Slack" },
  billing_preview_pdf:  { es: "Vista previa PDF",       en: "Preview PDF" },
  billing_prefactura:   { es: "Prefactura",             en: "Pre-invoice" },
  billing_factura_final:{ es: "Factura final",          en: "Final invoice" },
  billing_currency:     { es: "Moneda",                 en: "Currency" },
  billing_total:        { es: "Total",                  en: "Total" },
};

/**
 * Translate a key.
 * Falls back to en, then to the key itself.
 */
export function t(key, lang = "en") {
  return T[key]?.[lang] ?? T[key]?.en ?? key;
}
