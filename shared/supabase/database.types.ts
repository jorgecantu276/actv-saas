export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {

  "public": {
          Tables: {
            "actv_community_event_registration_options": {
                  Row: {
                    "community_event_id": string,"event_id": string,"position": number
                  }
                  ComputedFields: never
                  Insert: {
                    "community_event_id": string,"event_id": string,"position": number
                  }
                  Update: {
                    "community_event_id"?: string,"event_id"?: string,"position"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "actv_community_event_registration_optio_community_event_id_fkey"
      columns: ["community_event_id"]
isOneToOne: false
      referencedRelation: "actv_community_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "actv_community_event_registration_options_event_id_fkey"
      columns: ["event_id"]
isOneToOne: true
      referencedRelation: "eventos"
      referencedColumns: ["id"]
    }
                  ]
                },"actv_community_events": {
                  Row: {
                    "distance": string | null,"event_date": string,"flyer_path": string | null,"id": string,"linked_event_id": string | null,"name": string,"organizer": string | null,"published": boolean,"revision": number,"status": string,"venue": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "distance"?: string | null,"event_date": string,"flyer_path"?: string | null,"id"?: string,"linked_event_id"?: string | null,"name": string,"organizer"?: string | null,"published"?: boolean,"revision"?: number,"status"?: string,"venue"?: string | null
                  }
                  Update: {
                    "distance"?: string | null,"event_date"?: string,"flyer_path"?: string | null,"id"?: string,"linked_event_id"?: string | null,"name"?: string,"organizer"?: string | null,"published"?: boolean,"revision"?: number,"status"?: string,"venue"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "actv_community_events_linked_event_id_fkey"
      columns: ["linked_event_id"]
isOneToOne: true
      referencedRelation: "eventos"
      referencedColumns: ["id"]
    }
                  ]
                },"atletas": {
                  Row: {
                    "apellido": string,"ciudad": string | null,"club": string | null,"club_id": number | null,"created_at": string | null,"email": string | null,"fecha_nacimiento": string | null,"genero": string | null,"id": string,"nombre": string,"pr_10k": string | null,"pr_21k": string | null,"pr_42k": string | null,"pr_5k": string | null,"puntos_lealtad": number | null,"qr_code_id": string | null,"record_10k": string | null,"record_21k": string | null,"record_5k": string | null,"record_maraton": string | null,"talla_playera": string,"telefono": string,"telefono_emergencia": string,"usuario_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "apellido": string,"ciudad"?: string | null,"club"?: string | null,"club_id"?: number | null,"created_at"?: string | null,"email"?: string | null,"fecha_nacimiento"?: string | null,"genero"?: string | null,"id"?: string,"nombre": string,"pr_10k"?: string | null,"pr_21k"?: string | null,"pr_42k"?: string | null,"pr_5k"?: string | null,"puntos_lealtad"?: number | null,"qr_code_id"?: string | null,"record_10k"?: string | null,"record_21k"?: string | null,"record_5k"?: string | null,"record_maraton"?: string | null,"talla_playera": string,"telefono": string,"telefono_emergencia": string,"usuario_id"?: string | null
                  }
                  Update: {
                    "apellido"?: string,"ciudad"?: string | null,"club"?: string | null,"club_id"?: number | null,"created_at"?: string | null,"email"?: string | null,"fecha_nacimiento"?: string | null,"genero"?: string | null,"id"?: string,"nombre"?: string,"pr_10k"?: string | null,"pr_21k"?: string | null,"pr_42k"?: string | null,"pr_5k"?: string | null,"puntos_lealtad"?: number | null,"qr_code_id"?: string | null,"record_10k"?: string | null,"record_21k"?: string | null,"record_5k"?: string | null,"record_maraton"?: string | null,"talla_playera"?: string,"telefono"?: string,"telefono_emergencia"?: string,"usuario_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "atletas_club_id_fkey"
      columns: ["club_id"]
isOneToOne: false
      referencedRelation: "clubes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "atletas_usuario_id_fkey"
      columns: ["usuario_id"]
isOneToOne: false
      referencedRelation: "perfiles"
      referencedColumns: ["id"]
    }
                  ]
                },"clientes": {
                  Row: {
                    "created_at": string | null,"email": string | null,"empresa_o_club": string | null,"id": string,"nombre_completo": string,"telefono": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string | null,"email"?: string | null,"empresa_o_club"?: string | null,"id"?: string,"nombre_completo": string,"telefono"?: string | null
                  }
                  Update: {
                    "created_at"?: string | null,"email"?: string | null,"empresa_o_club"?: string | null,"id"?: string,"nombre_completo"?: string,"telefono"?: string | null
                  }
                  Relationships: [

                  ]
                },"clubes": {
                  Row: {
                    "created_at": string,"facebook_url": string | null,"id": number,"instagram_url": string | null,"logo_url": string | null,"nombre": string,"responsable1": string | null,"responsable2": string | null,"telefono1": string | null,"telefono2": string | null,"web_url": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"facebook_url"?: string | null,"id"?: number,"instagram_url"?: string | null,"logo_url"?: string | null,"nombre": string,"responsable1"?: string | null,"responsable2"?: string | null,"telefono1"?: string | null,"telefono2"?: string | null,"web_url"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"facebook_url"?: string | null,"id"?: number,"instagram_url"?: string | null,"logo_url"?: string | null,"nombre"?: string,"responsable1"?: string | null,"responsable2"?: string | null,"telefono1"?: string | null,"telefono2"?: string | null,"web_url"?: string | null
                  }
                  Relationships: [

                  ]
                },"cotizaciones": {
                  Row: {
                    "asistentes_esperados": number | null,"cliente_id": string | null,"created_at": string | null,"descuento": number | null,"descuento_valor": number | null,"desglose_servicios": Json | null,"estado": string | null,"fecha_evento": string | null,"folio": number,"followup_revision": number,"id": string,"iva": number | null,"nombre_evento": string,"quote_request_id": string | null,"subtotal": number | null,"tipo_descuento": string | null,"total": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "asistentes_esperados"?: number | null,"cliente_id"?: string | null,"created_at"?: string | null,"descuento"?: number | null,"descuento_valor"?: number | null,"desglose_servicios"?: Json | null,"estado"?: string | null,"fecha_evento"?: string | null,"folio"?: number,"followup_revision"?: number,"id"?: string,"iva"?: number | null,"nombre_evento": string,"quote_request_id"?: string | null,"subtotal"?: number | null,"tipo_descuento"?: string | null,"total"?: number | null
                  }
                  Update: {
                    "asistentes_esperados"?: number | null,"cliente_id"?: string | null,"created_at"?: string | null,"descuento"?: number | null,"descuento_valor"?: number | null,"desglose_servicios"?: Json | null,"estado"?: string | null,"fecha_evento"?: string | null,"folio"?: number,"followup_revision"?: number,"id"?: string,"iva"?: number | null,"nombre_evento"?: string,"quote_request_id"?: string | null,"subtotal"?: number | null,"tipo_descuento"?: string | null,"total"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "cotizaciones_cliente_id_fkey"
      columns: ["cliente_id"]
isOneToOne: false
      referencedRelation: "clientes"
      referencedColumns: ["id"]
    }
                  ]
                },"eventos": {
                  Row: {
                    "activo": boolean | null,"contacto": string | null,"created_at": string | null,"cupo_maximo": number | null,"descripcion": string | null,"distancia": string,"fecha": string,"folio_inicial": number | null,"id": string,"imagen_evento": string | null,"imagen_url": string | null,"nombre_carrera": string,"nombre_precio_1": string | null,"nombre_precio_2": string | null,"organizador": string,"precio_1": number | null,"precio_2": number | null,"ruta_url": string | null,"tienda_linea_url": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "activo"?: boolean | null,"contacto"?: string | null,"created_at"?: string | null,"cupo_maximo"?: number | null,"descripcion"?: string | null,"distancia": string,"fecha": string,"folio_inicial"?: number | null,"id"?: string,"imagen_evento"?: string | null,"imagen_url"?: string | null,"nombre_carrera": string,"nombre_precio_1"?: string | null,"nombre_precio_2"?: string | null,"organizador": string,"precio_1"?: number | null,"precio_2"?: number | null,"ruta_url"?: string | null,"tienda_linea_url"?: string | null
                  }
                  Update: {
                    "activo"?: boolean | null,"contacto"?: string | null,"created_at"?: string | null,"cupo_maximo"?: number | null,"descripcion"?: string | null,"distancia"?: string,"fecha"?: string,"folio_inicial"?: number | null,"id"?: string,"imagen_evento"?: string | null,"imagen_url"?: string | null,"nombre_carrera"?: string,"nombre_precio_1"?: string | null,"nombre_precio_2"?: string | null,"organizador"?: string,"precio_1"?: number | null,"precio_2"?: number | null,"ruta_url"?: string | null,"tienda_linea_url"?: string | null
                  }
                  Relationships: [

                  ]
                },"inscripciones": {
                  Row: {
                    "actv_eligible": boolean | null,"actv_order_item_id": string | null,"atleta_id": string | null,"created_at": string | null,"evento_id": string | null,"folio_asignado": string | null,"foto_evidencia": string | null,"id": string,"kit_entregado": boolean | null,"metodo_pago": string | null,"monto_pagado": number,"paquete_comprado": string | null,"usuario_id": string | null,"vendedor_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actv_eligible"?: boolean | null,"actv_order_item_id"?: string | null,"atleta_id"?: string | null,"created_at"?: string | null,"evento_id"?: string | null,"folio_asignado"?: string | null,"foto_evidencia"?: string | null,"id"?: string,"kit_entregado"?: boolean | null,"metodo_pago"?: string | null,"monto_pagado": number,"paquete_comprado"?: string | null,"usuario_id"?: string | null,"vendedor_id"?: string | null
                  }
                  Update: {
                    "actv_eligible"?: boolean | null,"actv_order_item_id"?: string | null,"atleta_id"?: string | null,"created_at"?: string | null,"evento_id"?: string | null,"folio_asignado"?: string | null,"foto_evidencia"?: string | null,"id"?: string,"kit_entregado"?: boolean | null,"metodo_pago"?: string | null,"monto_pagado"?: number,"paquete_comprado"?: string | null,"usuario_id"?: string | null,"vendedor_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "inscripciones_atleta_id_fkey"
      columns: ["atleta_id"]
isOneToOne: false
      referencedRelation: "atletas"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inscripciones_evento_id_fkey"
      columns: ["evento_id"]
isOneToOne: false
      referencedRelation: "eventos"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inscripciones_usuario_id_fkey"
      columns: ["usuario_id"]
isOneToOne: false
      referencedRelation: "perfiles"
      referencedColumns: ["id"]
    }
                  ]
                },"perfiles": {
                  Row: {
                    "email": string,"eventos_asignados": (string)[] | null,"id": string,"nombre_completo": string | null,"rol": string | null,"telefono": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "email": string,"eventos_asignados"?: (string)[] | null,"id": string,"nombre_completo"?: string | null,"rol"?: string | null,"telefono"?: string | null
                  }
                  Update: {
                    "email"?: string,"eventos_asignados"?: (string)[] | null,"id"?: string,"nombre_completo"?: string | null,"rol"?: string | null,"telefono"?: string | null
                  }
                  Relationships: [

                  ]
                },"servicios": {
                  Row: {
                    "created_at": string | null,"id": string,"nombre": string,"precio_unitario": number,"tipo_cobro": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string | null,"id"?: string,"nombre": string,"precio_unitario": number,"tipo_cobro": string
                  }
                  Update: {
                    "created_at"?: string | null,"id"?: string,"nombre"?: string,"precio_unitario"?: number,"tipo_cobro"?: string
                  }
                  Relationships: [

                  ]
                },"Tabla de Atletas": {
                  Row: {
                    "created_at": string,"id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: number
                  }
                  Update: {
                    "created_at"?: string,"id"?: number
                  }
                  Relationships: [

                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "actv_accept_my_participant_invitation":
{ Args: { "p_request_id": string }; Returns: Json
                           },
"actv_accept_participant_invitation":
{ Args: { "p_token": string }; Returns: Json
                           },
"actv_acquire_mp_dispatch":
{ Args: { "p_live_mode": boolean,"p_order_id": string }; Returns: Json
                           },
"actv_admin_begin_refund":
{ Args: { "p_live_mode": boolean,"p_operator": string,"p_order": string,"p_reason": string,"p_refund_application_fee": boolean }; Returns: Json
                           },
"actv_admin_begin_refund_legacy":
{ Args: { "p_live_mode": boolean,"p_operator": string,"p_order": string,"p_reason": string,"p_refund_application_fee": boolean }; Returns: Json
                           },
"actv_admin_finalize_refund":
{ Args: { "p_live_mode": boolean,"p_operator": string,"p_order": string,"p_refund": string,"p_request": string,"p_status": string }; Returns: string
                           },
"actv_admin_finish_refund":
{ Args: { "p_live_mode": boolean,"p_operator": string,"p_order": string,"p_refund": string,"p_request": string,"p_status": string }; Returns: undefined
                           },
"actv_admin_mp_reconciliation":
{ Args: { "p_live_mode": boolean,"p_operator": string,"p_order": string }; Returns: Json
                           },
"actv_admin_payment":
{ Args: { "p_live_mode": boolean,"p_operator": string,"p_order": string }; Returns: Json
                           },
"actv_admin_privacy_policy":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_admin_record_mp_refund":
{ Args: { "p_operator": string,"p_order": string,"p_payment": string,"p_refund": string,"p_request": string,"p_status": string }; Returns: string
                           },
"actv_admin_record_mp_refund_mode":
{ Args: { "p_live_mode": boolean,"p_operator": string,"p_order": string,"p_payment": string,"p_refund": string,"p_request": string,"p_status": string }; Returns: string
                           },
"actv_apply_mp_chargeback":
{ Args: { "p_case": string,"p_collector": string,"p_coverage": boolean,"p_lease": string,"p_payments": (string)[],"p_version": number }; Returns: number
                           },
"actv_apply_mp_chargeback_mode":
{ Args: { "p_case": string,"p_collector": string,"p_coverage": boolean,"p_lease": string,"p_live_mode": boolean,"p_payments": (string)[],"p_version": number }; Returns: number
                           },
"actv_apply_mp_direct":
{ Args: { "p_attempt_id": string,"p_fee": number,"p_notice_version": number,"p_payment_id": string,"p_refunded": number,"p_state": string }; Returns: Json
                           },
"actv_apply_mp_direct_mode":
{ Args: { "p_attempt_id": string,"p_fee": number,"p_live_mode": boolean,"p_notice_version": number,"p_payment_id": string,"p_refunded": number,"p_state": string }; Returns: Json
                           },
"actv_assign_payment_owner":
{ Args: { "p_email": string,"p_organizer": string,"p_reason": string,"p_user": string }; Returns: undefined
                           },
"actv_attach_mercadopago_preference":
{ Args: { "p_claim_id": string,"p_collector_id": string,"p_live_mode": boolean,"p_order_id": string,"p_preference_id": string }; Returns: Json
                           },
"actv_attach_provider":
{ Args: { "p_account_id": string,"p_live_mode": boolean,"p_order_id": string,"p_payment_id"?: string,"p_session_id"?: string }; Returns: Json
                           },
"actv_attach_stripe_elements":
{ Args: { "p_account_id": string,"p_live_mode": boolean,"p_order_id": string,"p_payment_id": string }; Returns: Json
                           },
"actv_attendance_history":
{ Args: { "p_registration_id": string }; Returns: Json
                           },
"actv_authorize_provider_attempt":
{ Args: { "p_attempt": string,"p_kind": string,"p_order_id": string }; Returns: boolean
                           },
"actv_availability":
{ Args: { "p_event_ids": (string)[] }; Returns: {
              "event_id": string,"used": number
            }[]
                           },
"actv_begin_mp_direct":
{ Args: { "p_order_id": string }; Returns: Json
                           },
"actv_begin_mp_expired_attempt_resolution":
{ Args: { "p_attempt": string,"p_operator": string,"p_order": string,"p_reason": string }; Returns: boolean
                           },
"actv_begin_mp_expired_attempt_resolution_mode":
{ Args: { "p_attempt": string,"p_live_mode": boolean,"p_operator": string,"p_order": string,"p_reason": string }; Returns: boolean
                           },
"actv_begin_mp_scoped_refund":
{ Args: { "p_duplicate": string,"p_items": (string)[],"p_operator": string,"p_order": string,"p_reason": string,"p_request": string,"p_scoped": boolean }; Returns: Json
                           },
"actv_begin_mp_scoped_refund_mode":
{ Args: { "p_duplicate": string,"p_items": (string)[],"p_live_mode": boolean,"p_operator": string,"p_order": string,"p_reason": string,"p_request": string,"p_scoped": boolean }; Returns: Json
                           },
"actv_begin_participant_refund":
{ Args: { "p_items": (string)[],"p_live_mode": boolean,"p_operator": string,"p_order": string,"p_participant_scoped": boolean,"p_reason": string,"p_refund_application_fee": boolean,"p_request": string }; Returns: Json
                           },
"actv_bind_mp_reviewed_refund":
{ Args: { "p_amount": number,"p_attempt": string,"p_case": string,"p_created": string,"p_items": (string)[],"p_operator": string,"p_order": string,"p_payment": string,"p_refund": string,"p_request": string,"p_status": string }; Returns: Json
                           },
"actv_bind_mp_reviewed_refund_mode":
{ Args: { "p_amount": number,"p_attempt": string,"p_case": string,"p_created": string,"p_items": (string)[],"p_live_mode": boolean,"p_operator": string,"p_order": string,"p_payment": string,"p_refund": string,"p_request": string,"p_status": string }; Returns: Json
                           },
"actv_calendar_flyer_access":
{ Args: { "p_action": string,"p_name": string }; Returns: boolean
                           },
"actv_can_work_event":
{ Args: { "p_event_id": string }; Returns: boolean
                           },
"actv_cancel_cash":
{ Args: { "p_order_id": string }; Returns: Json
                           },
"actv_cancel_unsubmitted_mp_refund":
{ Args: { "p_operator": string,"p_order": string,"p_reason": string,"p_request": string }; Returns: boolean
                           },
"actv_cancel_unsubmitted_mp_refund_mode":
{ Args: { "p_live_mode": boolean,"p_operator": string,"p_order": string,"p_reason": string,"p_request": string }; Returns: boolean
                           },
"actv_cash_incident_desk":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_cash_incident_status":
{ Args: { "p_order_id": string }; Returns: Json
                           },
"actv_cash_participant_refund":
{ Args: { "p_disbursed": boolean,"p_items": (string)[],"p_order": string,"p_participant_scoped": boolean,"p_reason": string,"p_request": string,"p_shift": string }; Returns: Json
                           },
"actv_cash_shift":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_catalog":
{ Args: { "p_event_id"?: string,"p_slug"?: string }; Returns: Json
                           },
"actv_catalog_batch":
{ Args: { "p_live_mode": boolean,"p_slugs": (string)[] }; Returns: Json
                           },
"actv_change_cash_tender":
{ Args: { "p_expected_prepared_at": string,"p_no_cash_received": boolean,"p_order_id": string,"p_previous": number,"p_received": number,"p_shift_id": string }; Returns: Json
                           },
"actv_check_participant_refund_provider":
{ Args: { "p_refunds": Json,"p_request": string }; Returns: undefined
                           },
"actv_checked_order":
{ Args: { "p_order_id": string }; Returns: undefined
                           },
"actv_checked_stripe_event":
{ Args: { "p_account_id": string,"p_event_id": string,"p_failure_code"?: string,"p_live_mode": boolean }; Returns: undefined
                           },
"actv_claim_mercadopago_preference":
{ Args: { "p_collector_id": string,"p_live_mode": boolean,"p_order_id": string }; Returns: string
                           },
"actv_claim_mp_chargeback":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_claim_mp_chargeback_mode":
{ Args: { "p_live_mode": boolean }; Returns: Json
                           },
"actv_claim_mp_direct":
{ Args: { "p_live_mode": boolean,"p_order_id": string }; Returns: Json
                           },
"actv_claim_mp_dispatch":
{ Args: { "p_attempt_id": string,"p_live_mode": boolean,"p_order_id": string }; Returns: boolean
                           },
"actv_claim_mp_known_refund":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_claim_mp_known_refund_mode":
{ Args: { "p_live_mode": boolean }; Returns: Json
                           },
"actv_claim_mp_refund_dispatch":
{ Args: { "p_attempt": string,"p_request": string }; Returns: boolean
                           },
"actv_claim_mp_refund_dispatch_mode":
{ Args: { "p_attempt": string,"p_live_mode": boolean,"p_request": string }; Returns: boolean
                           },
"actv_claim_mp_settlement":
{ Args: { "p_live_mode": boolean }; Returns: Json
                           },
"actv_claim_online_order":
{ Args: { "p_order_id": string,"p_status_token": string }; Returns: boolean
                           },
"actv_claim_payment_case":
{ Args: { "p_assign": boolean,"p_live_mode": boolean,"p_order_id": string }; Returns: boolean
                           },
"actv_claim_received_stripe_event":
{ Args: { "p_account_id": string,"p_event_id": string,"p_live_mode": boolean }; Returns: Json
                           },
"actv_claim_refund_recovery":
{ Args: { "p_limit": number,"p_live_mode": boolean }; Returns: Json
                           },
"actv_claim_runner_folio":
{ Args: { "p_event_id": string,"p_folio": string }; Returns: boolean
                           },
"actv_claim_stripe_elements_check":
{ Args: { "p_order_id": string }; Returns: boolean
                           },
"actv_claim_stripe_event_retry":
{ Args: { "p_live_mode": boolean }; Returns: Json
                           },
"actv_close_expired_mp_orders":
{ Args: { "p_limit": number }; Returns: number
                           },
"actv_close_expired_mp_orders_mode":
{ Args: { "p_limit": number,"p_live_mode": boolean }; Returns: number
                           },
"actv_close_mp_direct":
{ Args: { "p_order_id": string }; Returns: Json
                           },
"actv_close_shift":
{ Args: { "p_counted": number,"p_shift_id": string }; Returns: Json
                           },
"actv_close_stripe_elements":
{ Args: { "p_account_id": string,"p_live_mode": boolean,"p_order_id": string,"p_payment_id": string }; Returns: Json
                           },
"actv_close_unbound_terminals":
{ Args: { "p_live_mode": boolean }; Returns: undefined
                           },
"actv_community_editor_page":
{ Args: { "p_filter": string,"p_offset": number,"p_query": string }; Returns: Json
                           },
"actv_complete_guest_recovery":
{ Args: { "p_reason": string,"p_request": string }; Returns: boolean
                           },
"actv_configure_event":
{ Args: { "p_event_id": string,"p_online_enabled": boolean,"p_reader_id"?: string,"p_slug"?: string }; Returns: Json
                           },
"actv_confirm_cash":
{ Args: { "p_order_id": string,"p_received": number,"p_shift_id": string }; Returns: Json
                           },
"actv_confirm_mercadopago":
{ Args: { "p_amount": number,"p_collector_id": string,"p_currency": string,"p_live_mode": boolean,"p_order_id": string,"p_payment_id": string,"p_preference_id": string }; Returns: Json
                           },
"actv_confirm_stripe":
{ Args: { "p_account_id": string,"p_amount": number,"p_charge_id"?: string,"p_currency": string,"p_live_mode": boolean,"p_order_id": string,"p_payment_id": string,"p_session_id"?: string }; Returns: Json
                           },
"actv_consume_public_admission":
{ Args: { "p_digest": string }; Returns: boolean
                           },
"actv_correct_attendance":
{ Args: { "p_expected_revision": number,"p_present": boolean,"p_reason": string,"p_registration_id": string,"p_request_id": string }; Returns: Json
                           },
"actv_correct_kit_delivery":
{ Args: { "p_action": string,"p_event_id": string,"p_expected_delivered": boolean,"p_expected_reference": string,"p_expected_revision": string,"p_reason": string,"p_registration_id": string,"p_request_id": string }; Returns: Json
                           },
"actv_correct_registration":
{ Args: { "p_expected_revision": number,"p_patch": Json,"p_reason": string,"p_registration_id": string,"p_request_id": string }; Returns: Json
                           },
"actv_counter_reviews":
{ Args: { "p_event_id": string }; Returns: Json
                           },
"actv_create_mercadopago_order":
{ Args: { "p_buyer_email": string,"p_event_id": string,"p_items": Json,"p_live_mode": boolean,"p_request_id": string }; Returns: Json
                           },
"actv_create_order":
{ Args: { "p_buyer_email"?: string,"p_channel": string,"p_event_id": string,"p_items": Json,"p_live_mode"?: boolean,"p_operator"?: string,"p_relay"?: boolean,"p_request_id": string }; Returns: Json
                           },
"actv_create_organizer_event":
{ Args: { "p_capacity": number,"p_date": string,"p_name": string,"p_price": number,"p_slug": string }; Returns: Json
                           } |
{ Args: { "p_capacity": number,"p_date": string,"p_distance": string,"p_name": string,"p_price": number,"p_slug": string }; Returns: Json
                           },
"actv_create_participant_invitation":
{ Args: { "p_reason": string,"p_recipient_email": string,"p_registration_id": string,"p_request_id": string,"p_token": string,"p_verification_method": string }; Returns: Json
                           },
"actv_create_race_draft_once":
{ Args: { "p_event_id": string,"p_values": Json }; Returns: Json
                           },
"actv_create_staff_order":
{ Args: { "p_channel": string,"p_event_id": string,"p_items": Json,"p_relay"?: boolean,"p_request_id": string }; Returns: Json
                           },
"actv_defer_mp_chargeback":
{ Args: { "p_case": string,"p_error": string,"p_lease": string,"p_version": number,"p_wait": number }; Returns: undefined
                           },
"actv_defer_mp_chargeback_mode":
{ Args: { "p_case": string,"p_error": string,"p_lease": string,"p_live_mode": boolean,"p_version": number,"p_wait": number }; Returns: undefined
                           },
"actv_defer_mp_direct_lookup":
{ Args: { "p_attempt_id": string,"p_checked_at": string,"p_failure": string,"p_notice_version": number,"p_wait": number }; Returns: undefined
                           },
"actv_defer_mp_refund_lookup":
{ Args: { "p_lease": string,"p_refund": string,"p_request": string,"p_wait": number }; Returns: undefined
                           },
"actv_defer_mp_refund_lookup_mode":
{ Args: { "p_lease": string,"p_live_mode": boolean,"p_refund": string,"p_request": string,"p_wait": number }; Returns: undefined
                           },
"actv_delete_club":
{ Args: { "p_club_id": number }; Returns: boolean
                           },
"actv_emergency_close_cash_shift":
{ Args: { "p_counted": number,"p_reason": string,"p_shift_id": string }; Returns: Json
                           },
"actv_event_lifecycle":
{ Args: { "p_event_id": string }; Returns: Json
                           },
"actv_evidence_adopt_legacy":
{ Args: { "p_origin": string }; Returns: number
                           },
"actv_evidence_claim_cleanup":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_evidence_cleanup_status":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_evidence_finish_cleanup":
{ Args: { "p_error": string,"p_evidence": string,"p_lease": string }; Returns: undefined
                           },
"actv_evidence_hold":
{ Args: { "p_evidence": string,"p_hold": boolean }; Returns: undefined
                           },
"actv_evidence_policy":
{ Args: { "p_days": number }; Returns: undefined
                           },
"actv_evidence_storage_access":
{ Args: { "p_path": string,"p_upload": boolean }; Returns: boolean
                           },
"actv_find_admin_payment":
{ Args: { "p_event": string,"p_live_mode": boolean,"p_offset": number,"p_operator": string,"p_order": string,"p_reference": string,"p_state": string }; Returns: Json
                           },
"actv_find_staff_identity":
{ Args: { "p_email": string }; Returns: string
                           },
"actv_finish_mp_expired_attempt_resolution":
{ Args: { "p_attempt": string,"p_operator": string,"p_order": string,"p_payment": string,"p_status": string }; Returns: boolean
                           },
"actv_finish_mp_expired_attempt_resolution_mode":
{ Args: { "p_attempt": string,"p_live_mode": boolean,"p_operator": string,"p_order": string,"p_payment": string,"p_status": string }; Returns: boolean
                           },
"actv_finish_mp_settlement":
{ Args: { "p_lease": string,"p_live_mode": boolean,"p_observation": Json,"p_order": string }; Returns: string
                           },
"actv_finish_stripe_event":
{ Args: { "p_account_id": string,"p_event_id": string,"p_live_mode": boolean }; Returns: undefined
                           },
"actv_finish_stripe_event_retry":
{ Args: { "p_account_id": string,"p_event_id": string,"p_failure_code"?: string,"p_lease": string,"p_live_mode": boolean }; Returns: boolean
                           },
"actv_finish_stripe_event_with_reference":
{ Args: { "p_account_id": string,"p_event_id": string,"p_failure_code": string,"p_lease": string,"p_live_mode": boolean,"p_provider_request_id": string }; Returns: boolean
                           },
"actv_guest_checkout_status":
{ Args: { "p_live_mode": boolean,"p_order_id": string,"p_status_token": string }; Returns: Json
                           },
"actv_guest_order_participants":
{ Args: { "p_order_id": string,"p_status_token": string }; Returns: Json
                           },
"actv_guest_payment_receipt":
{ Args: { "p_live_mode": boolean,"p_order_id": string,"p_status_token": string }; Returns: Json
                           },
"actv_guest_race_info":
{ Args: { "p_event_id": string }; Returns: Json
                           },
"actv_guest_recovery_inbox":
{ Args: { "p_offset"?: number }; Returns: Json
                           },
"actv_incident_board":
{ Args: { "p_command": Json,"p_live_mode": boolean }; Returns: Json
                           },
"actv_is_payment_manager":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"actv_is_payment_staff":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"actv_kit_delivery_history":
{ Args: { "p_event_id": string,"p_registration_id": string }; Returns: Json
                           },
"actv_kit_evidence":
{ Args: { "p_action": string,"p_operator": string,"p_registration": string,"p_request": string }; Returns: Json
                           },
"actv_legacy_financial_summary":
{ Args: { "p_event_id"?: string,"p_limit"?: number,"p_offset"?: number,"p_query"?: string }; Returns: Json
                           },
"actv_list_admin_outflows":
{ Args: { "p_from": string,"p_live_mode": boolean,"p_offset": number,"p_operator": string,"p_to": string }; Returns: Json
                           },
"actv_list_admin_payments":
{ Args: { "p_channel": string,"p_from": string,"p_live_mode": boolean,"p_offset": number,"p_operator": string,"p_search": string,"p_state": string,"p_to": string }; Returns: Json
                           },
"actv_list_staff":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_maintenance_overview":
{ Args: { "p_live_mode": boolean }; Returns: Json
                           },
"actv_manager_correct_participant_owner":
{ Args: { "p_reason": string,"p_recipient_email": string,"p_registration_id": string }; Returns: boolean
                           },
"actv_manager_link_online_order":
{ Args: { "p_order_id": string,"p_proof": string,"p_reason": string,"p_recipient_email": string }; Returns: boolean
                           },
"actv_mark_closed":
{ Args: { "p_account_id": string,"p_live_mode": boolean,"p_order_id": string,"p_payment_id"?: string,"p_session_id"?: string }; Returns: Json
                           },
"actv_match_bank":
{ Args: { "p_account_id": string,"p_amount": number,"p_live_mode": boolean,"p_payout_id": string,"p_reference": string }; Returns: undefined
                           },
"actv_match_cash_deposit":
{ Args: { "p_amount": number,"p_reference": string,"p_shift_id": string }; Returns: Json
                           },
"actv_mp_attempt_state":
{ Args: { "p_order_id": string }; Returns: Json
                           },
"actv_mp_configure_event":
{ Args: { "p_enabled": boolean,"p_event_id": string }; Returns: Json
                           },
"actv_mp_confirm_foreign_notice":
{ Args: { "p_attempt_id": string,"p_notice_version": number,"p_payment_id": string }; Returns: boolean
                           },
"actv_mp_confirm_foreign_notice_mode":
{ Args: { "p_attempt_id": string,"p_live_mode": boolean,"p_notice_version": number,"p_payment_id": string }; Returns: boolean
                           },
"actv_mp_direct_available":
{ Args: { "p_collector_id": string,"p_event_id": string,"p_live_mode": boolean }; Returns: boolean
                           },
"actv_mp_direct_status":
{ Args: { "p_order_id": string,"p_status_token": string }; Returns: Json
                           },
"actv_mp_discard_foreign_notice":
{ Args: { "p_attempt_id": string,"p_notice_version": number,"p_payment_id": string }; Returns: undefined
                           },
"actv_mp_oauth_begin":
{ Args: { "p_browser_hash": string,"p_event_id": string,"p_live_mode": boolean,"p_operator": string,"p_state_hash": string,"p_verifier_ciphertext": string }; Returns: undefined
                           },
"actv_mp_oauth_claim_refresh":
{ Args: { "p_collector": string,"p_live_mode": boolean,"p_organizer": string }; Returns: Json
                           },
"actv_mp_oauth_consume":
{ Args: { "p_browser_hash": string,"p_live_mode": boolean,"p_state_hash": string }; Returns: Json
                           },
"actv_mp_oauth_credentials":
{ Args: { "p_event_id": string,"p_live_mode": boolean,"p_order_id": string }; Returns: Json
                           },
"actv_mp_oauth_finish_refresh":
{ Args: { "p_access": string,"p_claim": string,"p_collector": string,"p_expires_at": string,"p_live_mode": boolean,"p_organizer": string,"p_public_key": string,"p_refresh": string }; Returns: boolean
                           },
"actv_mp_oauth_save":
{ Args: { "p_access": string,"p_collector": string,"p_event_id": string,"p_expires_at": string,"p_generation": string,"p_live_mode": boolean,"p_operator": string,"p_organizer": string,"p_public_key": string,"p_refresh": string }; Returns: undefined
                           },
"actv_mp_organizer_status":
{ Args: { "p_event_id": string }; Returns: Json
                           },
"actv_my_guest_recovery_requests":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_my_online_orders":
{ Args: { "p_live_mode": boolean,"p_offset"?: number }; Returns: Json
                           },
"actv_my_participant_links":
{ Args: { "p_limit"?: number,"p_offset"?: number }; Returns: Json
                           },
"actv_my_runner_bests":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_my_runner_profile":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_my_unresolved_online_orders":
{ Args: { "p_live_mode": boolean,"p_offset"?: number }; Returns: Json
                           },
"actv_note_mp_chargeback":
{ Args: { "p_case": string,"p_error": string,"p_lease": string,"p_version": number }; Returns: undefined
                           },
"actv_note_mp_chargeback_mode":
{ Args: { "p_case": string,"p_error": string,"p_lease": string,"p_live_mode": boolean,"p_version": number }; Returns: undefined
                           },
"actv_note_mp_direct_lookup":
{ Args: { "p_attempt_id": string,"p_checked_at": string,"p_failure": string,"p_notice_version": number }; Returns: undefined
                           },
"actv_note_mp_submission_outcome":
{ Args: { "p_attempt_id": string,"p_cause_codes": (string)[],"p_http_status": number,"p_live_mode": boolean,"p_outcome": string,"p_provider_error": string }; Returns: boolean
                           },
"actv_note_refund_recovery":
{ Args: { "p_failure": string,"p_lease": string,"p_request": string }; Returns: undefined
                           },
"actv_open_shift":
{ Args: { "p_opening": number }; Returns: Json
                           },
"actv_operational_health":
{ Args: { "p_live_mode": boolean }; Returns: Json
                           },
"actv_operations_athlete_duplicate":
{ Args: { "p_name": string,"p_phone_last4": string,"p_surname": string }; Returns: boolean
                           },
"actv_operations_athletes":
{ Args: { "p_limit"?: number,"p_offset"?: number,"p_query"?: string }; Returns: Json
                           },
"actv_operations_athletes_page":
{ Args: { "p_club"?: string,"p_limit"?: number,"p_offset"?: number,"p_query"?: string,"p_sort"?: string }; Returns: Json
                           },
"actv_operations_club_members":
{ Args: { "p_club_id": number,"p_limit"?: number,"p_offset"?: number,"p_query"?: string }; Returns: Json
                           },
"actv_operations_clubs":
{ Args: { "p_limit"?: number,"p_offset"?: number,"p_query"?: string,"p_sort"?: string }; Returns: Json
                           },
"actv_operations_context":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_operations_event":
{ Args: { "p_event_id": string }; Returns: Json
                           },
"actv_operations_events":
{ Args: { "p_limit"?: number,"p_offset"?: number,"p_query"?: string }; Returns: Json
                           },
"actv_operations_export":
{ Args: { "p_club"?: string,"p_event_id"?: string,"p_filter"?: string,"p_kind": string,"p_query"?: string,"p_sort"?: string }; Returns: Json
                           },
"actv_operations_history":
{ Args: { "p_athlete_id": string,"p_limit"?: number,"p_offset"?: number }; Returns: Json
                           },
"actv_operations_roster":
{ Args: { "p_event_id": string,"p_filter"?: string,"p_limit"?: number,"p_offset"?: number,"p_query"?: string,"p_sort"?: string }; Returns: Json
                           },
"actv_operations_roster_scan":
{ Args: { "p_event_id": string,"p_filter"?: string,"p_query": string }; Returns: Json
                           },
"actv_operations_save_event":
{ Args: { "p_event_id": string,"p_values": Json }; Returns: Json
                           },
"actv_operations_save_event_guarded":
{ Args: { "p_event_id": string,"p_expected_revision": string,"p_values": Json }; Returns: Json
                           },
"actv_order_status":
{ Args: { "p_operator"?: string,"p_order_id": string,"p_status_token"?: string }; Returns: Json
                           },
"actv_organizer":
{ Args: { "p_event_id": string,"p_live_mode"?: boolean,"p_operator": string }; Returns: Json
                           },
"actv_organizer_applications":
{ Args: { "p_offset": number }; Returns: Json
                           },
"actv_organizer_attendance":
{ Args: { "p_event_id": string }; Returns: Json
                           },
"actv_organizer_event_detail":
{ Args: { "p_event_id": string }; Returns: Json
                           },
"actv_organizer_events":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_organizer_payment_provider":
{ Args: { "p_event_id": string }; Returns: Json
                           },
"actv_organizer_payment_status":
{ Args: { "p_event_id": string }; Returns: Json
                           },
"actv_organizer_signup":
{ Args: { "p_name": string }; Returns: Json
                           },
"actv_participant_link_status":
{ Args: { "p_registration_id": string }; Returns: Json
                           },
"actv_participant_refund_detail":
{ Args: { "p_order_id"?: string,"p_registration_id"?: string }; Returns: Json
                           },
"actv_payment_health":
{ Args: { "p_live_mode": boolean }; Returns: Json
                           },
"actv_payment_incident_page":
{ Args: { "p_limit": number,"p_live_mode": boolean,"p_offset": number }; Returns: Json
                           },
"actv_pending_participant_refunds":
{ Args: { "p_limit": number,"p_live_mode": boolean }; Returns: Json
                           },
"actv_pending_quote_requests":
{ Args: { "p_limit"?: number,"p_offset"?: number }; Returns: Json
                           },
"actv_pending_stripe":
{ Args: { "p_limit"?: number,"p_live_mode": boolean }; Returns: Json
                           },
"actv_pending_stripe_orders":
{ Args: { "p_limit": number,"p_live_mode": boolean }; Returns: Json
                           },
"actv_pilot_online_status":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_prepare_cash_refund":
{ Args: { "p_items": (string)[],"p_order": string,"p_participant_scoped": boolean,"p_reason": string,"p_request": string,"p_shift": string }; Returns: Json
                           },
"actv_prepare_cash_tender":
{ Args: { "p_order_id": string,"p_received": number,"p_shift_id": string }; Returns: Json
                           },
"actv_prepare_mp_direct":
{ Args: { "p_order_id": string }; Returns: Json
                           },
"actv_prepared_cash_refunds":
{ Args: { "p_order"?: string }; Returns: Json
                           },
"actv_preview_organizer_payment_provider":
{ Args: { "p_event_id": string,"p_provider": string }; Returns: Json
                           },
"actv_public_achievement":
{ Args: { "p_slug": string }; Returns: Json
                           },
"actv_public_capture_status":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_public_community_calendar":
{ Args: { "p_live_mode"?: boolean }; Returns: Json
                           },
"actv_public_community_edition":
{ Args: { "p_id": string,"p_live_mode"?: boolean }; Returns: Json
                           },
"actv_public_community_edition_exists":
{ Args: { "p_id": string }; Returns: boolean
                           },
"actv_public_event_edition":
{ Args: { "p_event_id": string,"p_live_mode"?: boolean }; Returns: Json
                           },
"actv_public_privacy_policy":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_public_race_info":
{ Args: { "p_live_mode"?: boolean,"p_slug": string }; Returns: Json
                           },
"actv_public_race_schedule":
{ Args: { "p_live_mode"?: boolean }; Returns: Json
                           },
"actv_public_races":
{ Args: { "p_live_mode"?: boolean }; Returns: Json
                           },
"actv_public_runner_profile":
{ Args: { "p_slug": string }; Returns: Json
                           },
"actv_publish_achievement":
{ Args: { "p_event_id": string,"p_folio": string }; Returns: string
                           },
"actv_queue_bound_mp_direct_notice":
{ Args: { "p_live_mode": boolean,"p_payment_id": string }; Returns: boolean
                           },
"actv_queue_mp_chargeback":
{ Args: { "p_case": string,"p_collector": string,"p_payment": string }; Returns: undefined
                           },
"actv_queue_mp_chargeback_mode":
{ Args: { "p_case": string,"p_collector": string,"p_live_mode": boolean,"p_payment": string }; Returns: undefined
                           },
"actv_queue_mp_verified_reference":
{ Args: { "p_attempt": string,"p_notice_version": number,"p_operator": string,"p_order": string,"p_payment": string,"p_reason": string }; Returns: boolean
                           },
"actv_queue_mp_verified_reference_mode":
{ Args: { "p_attempt": string,"p_live_mode": boolean,"p_notice_version": number,"p_operator": string,"p_order": string,"p_payment": string,"p_reason": string }; Returns: boolean
                           },
"actv_quote_followup":
{ Args: { "p_limit"?: number,"p_offset"?: number,"p_quote_id": string }; Returns: Json
                           },
"actv_quote_history":
{ Args: { "p_limit": number,"p_offset": number,"p_query": string,"p_sort": string }; Returns: Json
                           } |
{ Args: { "p_limit": number,"p_offset": number,"p_query": string,"p_sort": string,"p_state": string }; Returns: Json
                           },
"actv_quote_inbox":
{ Args: { "p_archived": boolean,"p_limit": number,"p_offset": number,"p_query": string }; Returns: Json
                           },
"actv_race_owners":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_read_mp_attempt_for_review":
{ Args: { "p_attempt": string,"p_operator": string,"p_order": string }; Returns: Json
                           },
"actv_read_mp_attempt_for_review_mode":
{ Args: { "p_attempt": string,"p_live_mode": boolean,"p_operator": string,"p_order": string }; Returns: Json
                           },
"actv_read_mp_payer_rejection":
{ Args: { "p_attempt": string,"p_operator": string,"p_order": string }; Returns: Json
                           },
"actv_read_mp_payer_rejection_mode":
{ Args: { "p_attempt": string,"p_live_mode": boolean,"p_operator": string,"p_order": string }; Returns: Json
                           },
"actv_read_mp_refund_recovery":
{ Args: { "p_duplicate": string,"p_operator": string,"p_order": string,"p_request": string }; Returns: Json
                           },
"actv_read_mp_refund_recovery_mode":
{ Args: { "p_duplicate": string,"p_live_mode": boolean,"p_operator": string,"p_order": string,"p_request": string }; Returns: Json
                           },
"actv_read_order":
{ Args: { "p_order_id": string }; Returns: Json
                           },
"actv_receive_stripe_event":
{ Args: { "p_account_id": string,"p_event_id": string,"p_live_mode": boolean,"p_object_id": string,"p_order_id"?: string,"p_type": string }; Returns: Json
                           },
"actv_reconciliation":
{ Args: { "p_from": string,"p_to": string }; Returns: Json
                           },
"actv_record_adjustment":
{ Args: { "p_account_id": string,"p_amount": number,"p_currency": string,"p_kind": string,"p_live_mode": boolean,"p_payment_id": string,"p_reference": string,"p_state": string }; Returns: undefined
                           },
"actv_record_admin_refund":
{ Args: { "p_live_mode": boolean,"p_order": string,"p_refund": string,"p_request": string,"p_status": string }; Returns: string
                           },
"actv_record_attendance":
{ Args: { "p_event_id": string,"p_registration_id": string }; Returns: boolean
                           },
"actv_record_mercadopago_reversal":
{ Args: { "p_collector_id": string,"p_live_mode": boolean,"p_order_id": string,"p_payment_id": string,"p_preference_id": string,"p_refunded_amount": number,"p_state": string }; Returns: Json
                           },
"actv_record_mp_direct_notice":
{ Args: { "p_attempt_id": string,"p_challenge_request"?: string,"p_challenge_url"?: string,"p_live_mode": boolean,"p_payment_id": string }; Returns: boolean
                           },
"actv_record_mp_dispatch_result":
{ Args: { "p_attempt": string,"p_refund": string,"p_request": string,"p_status": string }; Returns: Json
                           },
"actv_record_mp_dispatch_result_mode":
{ Args: { "p_attempt": string,"p_live_mode": boolean,"p_refund": string,"p_request": string,"p_status": string }; Returns: Json
                           },
"actv_record_mp_scoped_refund":
{ Args: { "p_attempt": string,"p_refund": string,"p_request": string,"p_status": string }; Returns: Json
                           },
"actv_record_mp_scoped_refund_mode":
{ Args: { "p_attempt": string,"p_live_mode": boolean,"p_refund": string,"p_request": string,"p_status": string }; Returns: Json
                           },
"actv_record_participant_refund":
{ Args: { "p_live_mode": boolean,"p_refund": string,"p_request": string,"p_status": string }; Returns: Json
                           },
"actv_record_payout_import":
{ Args: { "p_account_id": string,"p_amount": number,"p_automatic": boolean,"p_currency": string,"p_final_count": number,"p_final_net": number,"p_lines": Json,"p_live_mode": boolean,"p_payout_id": string,"p_state": string }; Returns: undefined
                           },
"actv_record_settlement":
{ Args: { "p_account_id": string,"p_amount": number,"p_currency": string,"p_lines"?: Json,"p_live_mode": boolean,"p_payout_id": string,"p_state": string }; Returns: undefined
                           },
"actv_record_stripe_event":
{ Args: { "p_account_id": string,"p_event_id": string,"p_live_mode": boolean,"p_object_id": string,"p_order_id"?: string,"p_type": string }; Returns: Json
                           },
"actv_record_worker_health":
{ Args: { "p_healthy": boolean,"p_live_mode": boolean,"p_worker": string }; Returns: undefined
                           },
"actv_recover_mp_direct":
{ Args: { "p_event_id": string,"p_live_mode": boolean,"p_request_id": string }; Returns: Json
                           },
"actv_recover_stripe_elements":
{ Args: { "p_event_id": string,"p_live_mode": boolean,"p_request_id": string }; Returns: Json
                           },
"actv_refresh_account":
{ Args: { "p_account_id": string,"p_live_mode": boolean,"p_ready": boolean }; Returns: undefined
                           },
"actv_registration_policy":
{ Args: { "p_event_id": string }; Returns: Json
                           },
"actv_registration_record":
{ Args: { "p_registration_id": string }; Returns: Json
                           },
"actv_reject_mp_submission":
{ Args: { "p_attempt_id": string,"p_live_mode": boolean }; Returns: boolean
                           },
"actv_request_counter_review":
{ Args: { "p_folio": string,"p_receipt": string }; Returns: undefined
                           },
"actv_request_guest_recovery":
{ Args: { "p_amount_minor": number,"p_provider": string,"p_purchase_date": string,"p_race": string }; Returns: Json
                           },
"actv_reserve_mp_direct":
{ Args: { "p_buyer_email": string,"p_collector_id": string,"p_event_id": string,"p_items": Json,"p_live_mode": boolean,"p_request_id": string }; Returns: Json
                           },
"actv_reserve_stripe_elements":
{ Args: { "p_buyer_email": string,"p_event_id": string,"p_items": Json,"p_live_mode": boolean,"p_request_id": string }; Returns: Json
                           },
"actv_resolve_cash_tender":
{ Args: { "p_amount": number,"p_order_id": string,"p_reason": string,"p_resolution": string }; Returns: Json
                           },
"actv_resolve_cash_tender_checked":
{ Args: { "p_amount": number,"p_expected_revision": string,"p_order_id": string,"p_reason": string,"p_resolution": string }; Returns: Json
                           },
"actv_resolve_mp_payer_rejection":
{ Args: { "p_attempt": string,"p_operator": string,"p_order": string,"p_reason": string }; Returns: boolean
                           },
"actv_resolve_mp_payer_rejection_mode":
{ Args: { "p_attempt": string,"p_live_mode": boolean,"p_operator": string,"p_order": string,"p_reason": string }; Returns: boolean
                           },
"actv_resolve_prepared_cash_refund":
{ Args: { "p_disbursed": boolean,"p_reason": string,"p_request": string }; Returns: Json
                           },
"actv_review_commission":
{ Args: { "p_enabled": boolean,"p_event_id": string,"p_expected_revision": string,"p_reason": string }; Returns: Json
                           },
"actv_review_organizer":
{ Args: { "p_approve": boolean,"p_email": string,"p_request": string }; Returns: Json
                           },
"actv_revoke_participant_invitation":
{ Args: { "p_reason": string,"p_request_id": string }; Returns: Json
                           },
"actv_runner_block":
{ Args: { "p_block": boolean,"p_slug": string }; Returns: Json
                           },
"actv_runner_club_feed":
{ Args: { "p_club": string }; Returns: Json
                           },
"actv_runner_community":
{ Args: { "p_query"?: string }; Returns: Json
                           },
"actv_runner_connection":
{ Args: { "p_slug": string }; Returns: Json
                           },
"actv_runner_dashboard":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_runner_follow":
{ Args: { "p_follow": boolean,"p_slug": string }; Returns: Json
                           },
"actv_runner_kudos":
{ Args: { "p_achievement": string,"p_liked": boolean,"p_slug": string }; Returns: Json
                           },
"actv_sale_receipt":
{ Args: { "p_event_id"?: string,"p_folio"?: string,"p_order_id"?: string,"p_registration_id"?: string }; Returns: Json
                           },
"actv_sales_status":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"actv_save_club":
{ Args: { "p_club_id": number,"p_fields": Json }; Returns: Json
                           },
"actv_save_community_event":
{ Args: { "p_distance": string,"p_event_date": string,"p_event_ids": (string)[],"p_expected_revision": number,"p_flyer_path": string,"p_id": string,"p_name": string,"p_organizer": string,"p_published": boolean,"p_status": string,"p_venue": string }; Returns: Json
                           },
"actv_save_privacy_policy":
{ Args: { "p_action": string,"p_arco_email": string,"p_controller_name": string,"p_domicile": string,"p_expected_revision": number,"p_notice_text": string,"p_source_reference": string }; Returns: Json
                           },
"actv_save_race_logistics":
{ Args: { "p_event_id": string,"p_pickup_details": string,"p_start_time": string,"p_venue": string }; Returns: Json
                           },
"actv_save_race_logistics_guarded":
{ Args: { "p_event_id": string,"p_expected": Json,"p_pickup_details": string,"p_start_time": string,"p_venue": string }; Returns: Json
                           },
"actv_save_runner_best":
{ Args: { "p_achieved_on": string,"p_distance": string,"p_elapsed_seconds": number,"p_remove"?: boolean }; Returns: Json
                           },
"actv_save_runner_network_profile":
{ Args: { "p_bio": string,"p_club_name": string,"p_cover_theme": string,"p_discoverable": boolean,"p_display_name": string,"p_next_goal": string,"p_photo_jpeg": string,"p_publish": boolean,"p_share_achievements": boolean }; Returns: Json
                           },
"actv_save_runner_profile":
{ Args: { "p_bio": string,"p_display_name": string,"p_photo_jpeg": string,"p_publish": boolean,"p_share_achievements": boolean }; Returns: Json
                           },
"actv_set_account":
{ Args: { "p_account_id": string,"p_event_id": string,"p_live_mode": boolean,"p_operator": string,"p_ready": boolean }; Returns: Json
                           },
"actv_set_kit_access":
{ Args: { "p_allowed": boolean,"p_event": string,"p_user": string }; Returns: boolean
                           },
"actv_set_online_relay":
{ Args: { "p_event_id": string,"p_team_size": number }; Returns: Json
                           },
"actv_set_organizer_payment_provider":
{ Args: { "p_event_id": string,"p_provider": string }; Returns: Json
                           },
"actv_set_organizer_payment_provider_guarded":
{ Args: { "p_confirm_unavailable": (string)[],"p_event_id": string,"p_expected_provider": string,"p_provider": string }; Returns: Json
                           },
"actv_set_pilot_online_gate":
{ Args: { "p_enabled": boolean,"p_event_ids": (string)[],"p_reason": string,"p_revision": number }; Returns: Json
                           },
"actv_set_quote_followup":
{ Args: { "p_expected_revision": number,"p_note": string,"p_quote_id": string,"p_request_id": string,"p_state": string }; Returns: Json
                           },
"actv_set_quote_request_archived":
{ Args: { "p_archived": boolean,"p_id": string,"p_reason": string }; Returns: boolean
                           },
"actv_set_registration_policy":
{ Args: { "p_event_id": string,"p_notice_text"?: string,"p_notice_version"?: string,"p_required_fields": (string)[],"p_waiver_text"?: string,"p_waiver_version"?: string }; Returns: Json
                           },
"actv_set_sales_pause":
{ Args: { "p_paused": boolean,"p_reason": string }; Returns: Json
                           },
"actv_set_staff_access":
{ Args: { "p_active"?: boolean,"p_events"?: (string)[],"p_name": string,"p_phone": string,"p_role": string,"p_user": string }; Returns: Json
                           },
"actv_staff_order_review":
{ Args: { "p_order_id": string }; Returns: Json
                           },
"actv_staff_order_status":
{ Args: { "p_order_id": string }; Returns: Json
                           },
"actv_staff_password_target":
{ Args: { "p_user": string }; Returns: boolean
                           },
"actv_staff_recent_orders":
{ Args: { "p_limit"?: number }; Returns: Json
                           },
"actv_staff_recover_order":
{ Args: { "p_order_id": string }; Returns: Json
                           },
"actv_submit_quote_request":
{ Args: { "p_attendees": number,"p_company": string,"p_details": string,"p_email": string,"p_event_date": string,"p_event_name": string,"p_id": string,"p_name": string,"p_phone": string }; Returns: boolean
                           },
"actv_transition_event":
{ Args: { "p_action": string,"p_event_id": string,"p_expected_revision": number,"p_new_date"?: string,"p_public_message": string,"p_reason": string,"p_request_id": string }; Returns: Json
                           },
"actv_unpublish_achievement":
{ Args: { "p_event_id": string,"p_folio": string }; Returns: boolean
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {

          }
        }
} as const
