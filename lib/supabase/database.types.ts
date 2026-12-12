export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: FinanceTables & {
      age_checkpoints: {
        Row: {
          age: string
          id: string
          kind: string
          label: string
          source_url: string
        }
        Insert: {
          age: string
          id: string
          kind: string
          label: string
          source_url: string
        }
        Update: {
          age?: string
          id?: string
          kind?: string
          label?: string
          source_url?: string
        }
        Relationships: []
      }
      api_usage: {
        Row: {
          cost_cents: number | null
          created_at: string
          error_message: string | null
          family_id: string | null
          id: string
          input_tokens: number | null
          model: string
          output_tokens: number | null
          response_preview: string | null
          skill_name: string
          user_id: string | null
        }
        Insert: {
          cost_cents?: number | null
          created_at?: string
          error_message?: string | null
          family_id?: string | null
          id?: string
          input_tokens?: number | null
          model: string
          output_tokens?: number | null
          response_preview?: string | null
          skill_name: string
          user_id?: string | null
        }
        Update: {
          cost_cents?: number | null
          created_at?: string
          error_message?: string | null
          family_id?: string | null
          id?: string
          input_tokens?: number | null
          model?: string
          output_tokens?: number | null
          response_preview?: string | null
          skill_name?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "api_usage_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "api_usage_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          created_at: string
          family_id: string | null
          id: string
          metadata: Json | null
          row_id: string | null
          table_name: string | null
          user_id: string | null
        }
        Insert: {
          action: string
          created_at?: string
          family_id?: string | null
          id?: string
          metadata?: Json | null
          row_id?: string | null
          table_name?: string | null
          user_id?: string | null
        }
        Update: {
          action?: string
          created_at?: string
          family_id?: string | null
          id?: string
          metadata?: Json | null
          row_id?: string | null
          table_name?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_log_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_log_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      baby_events: {
        Row: {
          client_ref: string | null
          created_at: string
          ended_at: string | null
          event_type: string
          family_id: string
          id: string
          kid_id: string | null
          logged_by_user_id: string | null
          note: string | null
          payload: Json
          source: string
          started_at: string
          written_by: string
        }
        Insert: {
          client_ref?: string | null
          created_at?: string
          ended_at?: string | null
          event_type: string
          family_id: string
          id?: string
          kid_id?: string | null
          logged_by_user_id?: string | null
          note?: string | null
          payload?: Json
          source?: string
          started_at: string
          written_by?: string
        }
        Update: {
          client_ref?: string | null
          created_at?: string
          ended_at?: string | null
          event_type?: string
          family_id?: string
          id?: string
          kid_id?: string | null
          logged_by_user_id?: string | null
          note?: string | null
          payload?: Json
          source?: string
          started_at?: string
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "baby_events_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "baby_events_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "baby_events_logged_by_user_id_fkey"
            columns: ["logged_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      baby_predictions: {
        Row: {
          actual_event_id: string | null
          basis: Json
          created_at: string
          error_minutes: number | null
          family_id: string
          id: string
          kid_id: string
          made_at: string
          predicted_for: unknown
          prediction_type: string
        }
        Insert: {
          actual_event_id?: string | null
          basis: Json
          created_at?: string
          error_minutes?: number | null
          family_id: string
          id?: string
          kid_id: string
          made_at?: string
          predicted_for: unknown
          prediction_type: string
        }
        Update: {
          actual_event_id?: string | null
          basis?: Json
          created_at?: string
          error_minutes?: number | null
          family_id?: string
          id?: string
          kid_id?: string
          made_at?: string
          predicted_for?: unknown
          prediction_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "baby_predictions_actual_event_id_fkey"
            columns: ["actual_event_id"]
            isOneToOne: false
            referencedRelation: "baby_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "baby_predictions_actual_event_id_fkey"
            columns: ["actual_event_id"]
            isOneToOne: false
            referencedRelation: "v_contractions_recent"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "baby_predictions_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "baby_predictions_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
        ]
      }
      baby_share_links: {
        Row: {
          created_at: string
          created_by_user_id: string | null
          expires_at: string
          family_id: string
          id: string
          label: string
          last_viewed_at: string | null
          revoked_at: string | null
          scope: string
          shift_id: string | null
          token: string
          view_count: number
          window_hours: number
        }
        Insert: {
          created_at?: string
          created_by_user_id?: string | null
          expires_at: string
          family_id: string
          id?: string
          label: string
          last_viewed_at?: string | null
          revoked_at?: string | null
          scope: string
          shift_id?: string | null
          token: string
          view_count?: number
          window_hours?: number
        }
        Update: {
          created_at?: string
          created_by_user_id?: string | null
          expires_at?: string
          family_id?: string
          id?: string
          label?: string
          last_viewed_at?: string | null
          revoked_at?: string | null
          scope?: string
          shift_id?: string | null
          token?: string
          view_count?: number
          window_hours?: number
        }
        Relationships: [
          {
            foreignKeyName: "baby_share_links_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "baby_share_links_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "baby_share_links_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "caregiver_shifts"
            referencedColumns: ["id"]
          },
        ]
      }
      barcodes: {
        Row: {
          brand: string | null
          created_at: string
          family_id: string
          id: string
          ingredient_id: string | null
          product_name: string | null
          upc: string
        }
        Insert: {
          brand?: string | null
          created_at?: string
          family_id: string
          id?: string
          ingredient_id?: string | null
          product_name?: string | null
          upc: string
        }
        Update: {
          brand?: string | null
          created_at?: string
          family_id?: string
          id?: string
          ingredient_id?: string | null
          product_name?: string | null
          upc?: string
        }
        Relationships: [
          {
            foreignKeyName: "barcodes_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "barcodes_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
        ]
      }
      captures: {
        Row: {
          answer: string | null
          answered_at: string | null
          answered_by: string | null
          category_id: string | null
          completed_at: string | null
          created_at: string
          created_by_user_id: string | null
          family_id: string
          id: string
          kind: string
          source_url: string | null
          status: string
          text: string
          voice_transcription: boolean
        }
        ComputedFields: never
        Insert: {
          answer?: string | null
          answered_at?: string | null
          answered_by?: string | null
          category_id?: string | null
          completed_at?: string | null
          created_at?: string
          created_by_user_id?: string | null
          family_id: string
          id?: string
          kind?: string
          source_url?: string | null
          status?: string
          text: string
          voice_transcription?: boolean
        }
        Update: {
          answer?: string | null
          answered_at?: string | null
          answered_by?: string | null
          category_id?: string | null
          completed_at?: string | null
          created_at?: string
          created_by_user_id?: string | null
          family_id?: string
          id?: string
          kind?: string
          source_url?: string | null
          status?: string
          text?: string
          voice_transcription?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "captures_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "captures_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "captures_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      care_logs: {
        Row: {
          at: string
          created_at: string
          created_by: string | null
          family_id: string
          id: string
          kind: string
          payload: Json
          person_user_id: string
          written_by: string
        }
        Insert: {
          at?: string
          created_at?: string
          created_by?: string | null
          family_id: string
          id?: string
          kind: string
          payload?: Json
          person_user_id: string
          written_by?: string
        }
        Update: {
          at?: string
          created_at?: string
          created_by?: string | null
          family_id?: string
          id?: string
          kind?: string
          payload?: Json
          person_user_id?: string
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "care_logs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "care_logs_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "care_logs_person_user_id_fkey"
            columns: ["person_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      care_medications: {
        Row: {
          active: boolean
          created_at: string
          dose: string | null
          family_id: string
          id: string
          interval_hours: number | null
          name: string
          notes: string | null
          person_user_id: string
          purpose: string | null
          written_by: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          dose?: string | null
          family_id: string
          id?: string
          interval_hours?: number | null
          name: string
          notes?: string | null
          person_user_id: string
          purpose?: string | null
          written_by?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          dose?: string | null
          family_id?: string
          id?: string
          interval_hours?: number | null
          name?: string
          notes?: string | null
          person_user_id?: string
          purpose?: string | null
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "care_medications_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "care_medications_person_user_id_fkey"
            columns: ["person_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      care_profiles: {
        Row: {
          bp_reminders: boolean
          conditions: string[]
          delivered_on: string | null
          delivery_type: string | null
          exercise_cleared_on: string | null
          family_id: string
          lactating: boolean
          notes: string | null
          person_user_id: string
          updated_at: string
        }
        Insert: {
          bp_reminders?: boolean
          conditions?: string[]
          delivered_on?: string | null
          delivery_type?: string | null
          exercise_cleared_on?: string | null
          family_id: string
          lactating?: boolean
          notes?: string | null
          person_user_id: string
          updated_at?: string
        }
        Update: {
          bp_reminders?: boolean
          conditions?: string[]
          delivered_on?: string | null
          delivery_type?: string | null
          exercise_cleared_on?: string | null
          family_id?: string
          lactating?: boolean
          notes?: string | null
          person_user_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "care_profiles_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "care_profiles_person_user_id_fkey"
            columns: ["person_user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      caregiver_mileage: {
        Row: {
          caregiver_id: string
          created_at: string
          family_id: string
          id: string
          miles: number
          purpose: string | null
          rate_per_mile_cents: number | null
          reimbursed_at: string | null
          trip_date: string
        }
        Insert: {
          caregiver_id: string
          created_at?: string
          family_id: string
          id?: string
          miles: number
          purpose?: string | null
          rate_per_mile_cents?: number | null
          reimbursed_at?: string | null
          trip_date: string
        }
        Update: {
          caregiver_id?: string
          created_at?: string
          family_id?: string
          id?: string
          miles?: number
          purpose?: string | null
          rate_per_mile_cents?: number | null
          reimbursed_at?: string | null
          trip_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "caregiver_mileage_caregiver_id_fkey"
            columns: ["caregiver_id"]
            isOneToOne: false
            referencedRelation: "caregivers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "caregiver_mileage_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      caregiver_shifts: {
        Row: {
          caregiver_id: string
          created_at: string
          end_at: string
          family_id: string
          id: string
          kid_names: string[] | null
          start_at: string
        }
        Insert: {
          caregiver_id: string
          created_at?: string
          end_at: string
          family_id: string
          id?: string
          kid_names?: string[] | null
          start_at: string
        }
        Update: {
          caregiver_id?: string
          created_at?: string
          end_at?: string
          family_id?: string
          id?: string
          kid_names?: string[] | null
          start_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "caregiver_shifts_caregiver_id_fkey"
            columns: ["caregiver_id"]
            isOneToOne: false
            referencedRelation: "caregivers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "caregiver_shifts_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      caregiver_timesheets: {
        Row: {
          caregiver_id: string
          created_at: string
          end_at: string
          family_id: string
          hourly_rate_cents: number | null
          hours: number | null
          id: string
          notes: string | null
          paid_at: string | null
          start_at: string
        }
        Insert: {
          caregiver_id: string
          created_at?: string
          end_at: string
          family_id: string
          hourly_rate_cents?: number | null
          hours?: number | null
          id?: string
          notes?: string | null
          paid_at?: string | null
          start_at: string
        }
        Update: {
          caregiver_id?: string
          created_at?: string
          end_at?: string
          family_id?: string
          hourly_rate_cents?: number | null
          hours?: number | null
          id?: string
          notes?: string | null
          paid_at?: string | null
          start_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "caregiver_timesheets_caregiver_id_fkey"
            columns: ["caregiver_id"]
            isOneToOne: false
            referencedRelation: "caregivers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "caregiver_timesheets_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      caregivers: {
        Row: {
          created_at: string
          email: string | null
          family_id: string
          id: string
          name: string
          notes: string | null
          phone: string | null
          role: Database["public"]["Enums"]["caregiver_role"]
        }
        Insert: {
          created_at?: string
          email?: string | null
          family_id: string
          id?: string
          name: string
          notes?: string | null
          phone?: string | null
          role: Database["public"]["Enums"]["caregiver_role"]
        }
        Update: {
          created_at?: string
          email?: string | null
          family_id?: string
          id?: string
          name?: string
          notes?: string | null
          phone?: string | null
          role?: Database["public"]["Enums"]["caregiver_role"]
        }
        Relationships: [
          {
            foreignKeyName: "caregivers_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          created_at: string
          family_id: string
          icon: string | null
          id: string
          is_default: boolean
          name: string
          sort_order: number
          urgent: boolean
        }
        Insert: {
          created_at?: string
          family_id: string
          icon?: string | null
          id?: string
          is_default?: boolean
          name: string
          sort_order?: number
          urgent?: boolean
        }
        Update: {
          created_at?: string
          family_id?: string
          icon?: string | null
          id?: string
          is_default?: boolean
          name?: string
          sort_order?: number
          urgent?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "categories_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      deleted_items: {
        Row: {
          children: Json | null
          deleted_at: string
          deleted_by_user_id: string | null
          expires_at: string
          family_id: string
          id: string
          restored_at: string | null
          row_data: Json
          row_id: string
          source_table: string
        }
        Insert: {
          children?: Json | null
          deleted_at?: string
          deleted_by_user_id?: string | null
          expires_at?: string
          family_id: string
          id?: string
          restored_at?: string | null
          row_data: Json
          row_id: string
          source_table: string
        }
        Update: {
          children?: Json | null
          deleted_at?: string
          deleted_by_user_id?: string | null
          expires_at?: string
          family_id?: string
          id?: string
          restored_at?: string | null
          row_data?: Json
          row_id?: string
          source_table?: string
        }
        Relationships: [
          {
            foreignKeyName: "deleted_items_deleted_by_user_id_fkey"
            columns: ["deleted_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deleted_items_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      digests: {
        Row: {
          blind_spots: Json | null
          content: string
          created_at: string
          family_id: string
          id: string
          sent_at: string | null
          week_start_date: string
        }
        Insert: {
          blind_spots?: Json | null
          content: string
          created_at?: string
          family_id: string
          id?: string
          sent_at?: string | null
          week_start_date: string
        }
        Update: {
          blind_spots?: Json | null
          content?: string
          created_at?: string
          family_id?: string
          id?: string
          sent_at?: string | null
          week_start_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "digests_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      documents: {
        Row: {
          created_at: string
          doc_type: string | null
          family_id: string
          file_size_bytes: number | null
          file_url: string
          id: string
          indexed_at: string | null
          ocr_text: string | null
          tags: string[] | null
          title: string
          uploaded_by_user_id: string | null
        }
        Insert: {
          created_at?: string
          doc_type?: string | null
          family_id: string
          file_size_bytes?: number | null
          file_url: string
          id?: string
          indexed_at?: string | null
          ocr_text?: string | null
          tags?: string[] | null
          title: string
          uploaded_by_user_id?: string | null
        }
        Update: {
          created_at?: string
          doc_type?: string | null
          family_id?: string
          file_size_bytes?: number | null
          file_url?: string
          id?: string
          indexed_at?: string | null
          ocr_text?: string | null
          tags?: string[] | null
          title?: string
          uploaded_by_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "documents_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_uploaded_by_user_id_fkey"
            columns: ["uploaded_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      event_items: {
        Row: {
          answer: string | null
          body: string
          created_at: string
          detail: string | null
          done: boolean
          event_id: string
          family_id: string
          id: string
          kind: string
          position: number
          source_title: string | null
          source_url: string | null
          template_key: string | null
          written_by: string
        }
        Insert: {
          answer?: string | null
          body: string
          created_at?: string
          detail?: string | null
          done?: boolean
          event_id: string
          family_id: string
          id?: string
          kind: string
          position?: number
          source_title?: string | null
          source_url?: string | null
          template_key?: string | null
          written_by?: string
        }
        Update: {
          answer?: string | null
          body?: string
          created_at?: string
          detail?: string | null
          done?: boolean
          event_id?: string
          family_id?: string
          id?: string
          kind?: string
          position?: number
          source_title?: string | null
          source_url?: string | null
          template_key?: string | null
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_items_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "family_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_items_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      email_drafts: {
        Row: {
          approved_at: string | null
          approved_by_user_id: string | null
          body: string
          capture_id: string | null
          cc_addresses: string[]
          created_at: string
          family_id: string
          gmail_message_id: string | null
          id: string
          reply_to_thread: string | null
          requested_by_user_id: string | null
          send_from: string
          sent_at: string | null
          status: string
          subject: string
          to_addresses: string[]
          updated_at: string
          why: string | null
          written_by: string
        }
        Insert: {
          approved_at?: string | null
          approved_by_user_id?: string | null
          body: string
          capture_id?: string | null
          cc_addresses?: string[]
          created_at?: string
          family_id: string
          gmail_message_id?: string | null
          id?: string
          reply_to_thread?: string | null
          requested_by_user_id?: string | null
          send_from?: string
          sent_at?: string | null
          status?: string
          subject: string
          to_addresses: string[]
          updated_at?: string
          why?: string | null
          written_by?: string
        }
        Update: {
          approved_at?: string | null
          approved_by_user_id?: string | null
          body?: string
          capture_id?: string | null
          cc_addresses?: string[]
          created_at?: string
          family_id?: string
          gmail_message_id?: string | null
          id?: string
          reply_to_thread?: string | null
          requested_by_user_id?: string | null
          send_from?: string
          sent_at?: string | null
          status?: string
          subject?: string
          to_addresses?: string[]
          updated_at?: string
          why?: string | null
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_drafts_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_drafts_capture_id_fkey"
            columns: ["capture_id"]
            isOneToOne: false
            referencedRelation: "captures"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_drafts_requested_by_user_id_fkey"
            columns: ["requested_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_drafts_approved_by_user_id_fkey"
            columns: ["approved_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      evidence_cards: {
        Row: {
          answer: string
          child_age_days: number | null
          citations: Json
          created_at: string
          created_by_user_id: string | null
          event_id: string | null
          family_id: string
          id: string
          kid_id: string | null
          question: string
          source_id: string | null
          written_by: string
        }
        ComputedFields: never
        Insert: {
          answer: string
          child_age_days?: number | null
          citations?: Json
          created_at?: string
          created_by_user_id?: string | null
          event_id?: string | null
          family_id: string
          id?: string
          kid_id?: string | null
          question: string
          source_id?: string | null
          written_by?: string
        }
        Update: {
          answer?: string
          child_age_days?: number | null
          citations?: Json
          created_at?: string
          created_by_user_id?: string | null
          event_id?: string | null
          family_id?: string
          id?: string
          kid_id?: string | null
          question?: string
          source_id?: string | null
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "evidence_cards_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evidence_cards_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "family_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evidence_cards_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evidence_cards_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evidence_cards_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "shared_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      expenses: {
        Row: {
          amount_cents: number
          category: string | null
          created_at: string
          family_id: string
          id: string
          merchant: string | null
          notes: string | null
          paid_by_user_id: string | null
          purchased_at: string | null
          source_receipt_id: string | null
        }
        Insert: {
          amount_cents: number
          category?: string | null
          created_at?: string
          family_id: string
          id?: string
          merchant?: string | null
          notes?: string | null
          paid_by_user_id?: string | null
          purchased_at?: string | null
          source_receipt_id?: string | null
        }
        Update: {
          amount_cents?: number
          category?: string | null
          created_at?: string
          family_id?: string
          id?: string
          merchant?: string | null
          notes?: string | null
          paid_by_user_id?: string | null
          purchased_at?: string | null
          source_receipt_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "expenses_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_paid_by_user_id_fkey"
            columns: ["paid_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_source_receipt_id_fkey"
            columns: ["source_receipt_id"]
            isOneToOne: false
            referencedRelation: "receipts"
            referencedColumns: ["id"]
          },
        ]
      }
      families: {
        Row: {
          city: string | null
          created_at: string
          day_start_time: string
          default_serves: number
          id: string
          name: string
          timezone: string
        }
        Insert: {
          city?: string | null
          created_at?: string
          day_start_time?: string
          default_serves?: number
          id?: string
          name: string
          timezone?: string
        }
        Update: {
          city?: string | null
          created_at?: string
          day_start_time?: string
          default_serves?: number
          id?: string
          name?: string
          timezone?: string
        }
        Relationships: []
      }
      family_events: {
        Row: {
          checkpoint_id: string | null
          created_at: string
          created_by: string | null
          ends_at: string | null
          family_id: string
          id: string
          kid_id: string | null
          kind: string
          location: string | null
          notes: string | null
          outcome: string | null
          person_user_id: string | null
          starts_at: string
          status: string
          title: string
          updated_at: string
          with_whom: string | null
          written_by: string
        }
        Insert: {
          checkpoint_id?: string | null
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          family_id: string
          id?: string
          kid_id?: string | null
          kind?: string
          location?: string | null
          notes?: string | null
          outcome?: string | null
          person_user_id?: string | null
          starts_at: string
          status?: string
          title: string
          updated_at?: string
          with_whom?: string | null
          written_by?: string
        }
        Update: {
          checkpoint_id?: string | null
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          family_id?: string
          id?: string
          kid_id?: string | null
          kind?: string
          location?: string | null
          notes?: string | null
          outcome?: string | null
          person_user_id?: string | null
          starts_at?: string
          status?: string
          title?: string
          updated_at?: string
          with_whom?: string | null
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_events_checkpoint_id_fkey"
            columns: ["checkpoint_id"]
            isOneToOne: false
            referencedRelation: "age_checkpoints"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_events_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_events_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_events_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_events_person_user_id_fkey"
            columns: ["person_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      family_invites: {
        Row: {
          accepted_at: string | null
          created_at: string
          email: string
          expires_at: string
          family_id: string
          id: string
          role: string
          token: string
        }
        Insert: {
          accepted_at?: string | null
          created_at?: string
          email: string
          expires_at: string
          family_id: string
          id?: string
          role?: string
          token: string
        }
        Update: {
          accepted_at?: string | null
          created_at?: string
          email?: string
          expires_at?: string
          family_id?: string
          id?: string
          role?: string
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_invites_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      family_members: {
        Row: {
          family_id: string
          joined_at: string
          role: string
          user_id: string
        }
        Insert: {
          family_id: string
          joined_at?: string
          role: string
          user_id: string
        }
        Update: {
          family_id?: string
          joined_at?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_members_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      feedback: {
        Row: {
          category: string | null
          content: string
          created_at: string
          family_id: string | null
          id: string
          user_id: string | null
        }
        Insert: {
          category?: string | null
          content: string
          created_at?: string
          family_id?: string | null
          id?: string
          user_id?: string | null
        }
        Update: {
          category?: string | null
          content?: string
          created_at?: string
          family_id?: string | null
          id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "feedback_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feedback_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      grocery_items: {
        Row: {
          completed_at: string | null
          created_at: string
          created_by_user_id: string | null
          dedup_group_id: string | null
          family_id: string
          id: string
          in_cart: boolean
          ingredient_id: string | null
          name: string
          qty_unit: string | null
          qty_value: number | null
          quantity: string | null
          requires_review: boolean
          source_capture_id: string | null
          store_id: string | null
          written_by: string
        }
        Insert: {
          completed_at?: string | null
          created_at?: string
          created_by_user_id?: string | null
          dedup_group_id?: string | null
          family_id: string
          id?: string
          in_cart?: boolean
          ingredient_id?: string | null
          name: string
          qty_unit?: string | null
          qty_value?: number | null
          quantity?: string | null
          requires_review?: boolean
          source_capture_id?: string | null
          store_id?: string | null
          written_by?: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          created_by_user_id?: string | null
          dedup_group_id?: string | null
          family_id?: string
          id?: string
          in_cart?: boolean
          ingredient_id?: string | null
          name?: string
          qty_unit?: string | null
          qty_value?: number | null
          quantity?: string | null
          requires_review?: boolean
          source_capture_id?: string | null
          store_id?: string | null
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "grocery_items_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grocery_items_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grocery_items_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grocery_items_source_capture_id_fkey"
            columns: ["source_capture_id"]
            isOneToOne: false
            referencedRelation: "captures"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grocery_items_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      ideas: {
        Row: {
          created_at: string
          created_by_user_id: string | null
          details: Json
          family_id: string
          id: string
          kid_id: string | null
          kind: string
          planned_event_id: string | null
          source_id: string | null
          status: string
          summary: string | null
          tags: string[]
          title: string
          updated_at: string
          written_by: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by_user_id?: string | null
          details?: Json
          family_id: string
          id?: string
          kid_id?: string | null
          kind: string
          planned_event_id?: string | null
          source_id?: string | null
          status?: string
          summary?: string | null
          tags?: string[]
          title: string
          updated_at?: string
          written_by?: string
        }
        Update: {
          created_at?: string
          created_by_user_id?: string | null
          details?: Json
          family_id?: string
          id?: string
          kid_id?: string | null
          kind?: string
          planned_event_id?: string | null
          source_id?: string | null
          status?: string
          summary?: string | null
          tags?: string[]
          title?: string
          updated_at?: string
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "ideas_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ideas_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ideas_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ideas_planned_event_id_fkey"
            columns: ["planned_event_id"]
            isOneToOne: false
            referencedRelation: "family_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ideas_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "shared_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      inbox_emails: {
        Row: {
          body: string | null
          family_id: string
          from_address: string
          id: string
          parsed_at: string | null
          parsed_output: Json | null
          received_at: string
          subject: string | null
        }
        Insert: {
          body?: string | null
          family_id: string
          from_address: string
          id?: string
          parsed_at?: string | null
          parsed_output?: Json | null
          received_at?: string
          subject?: string | null
        }
        Update: {
          body?: string | null
          family_id?: string
          from_address?: string
          id?: string
          parsed_at?: string | null
          parsed_output?: Json | null
          received_at?: string
          subject?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inbox_emails_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      inbox_forward_addresses: {
        Row: {
          created_at: string
          family_id: string
          forward_address: string
          id: string
        }
        Insert: {
          created_at?: string
          family_id: string
          forward_address: string
          id?: string
        }
        Update: {
          created_at?: string
          family_id?: string
          forward_address?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "inbox_forward_addresses_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: true
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      ingredient_form_units: {
        Row: {
          created_at: string
          equiv_qty: number
          equiv_unit: string
          form_name: string
          ingredient_id: string
          source: string
        }
        Insert: {
          created_at?: string
          equiv_qty: number
          equiv_unit: string
          form_name: string
          ingredient_id: string
          source: string
        }
        Update: {
          created_at?: string
          equiv_qty?: number
          equiv_unit?: string
          form_name?: string
          ingredient_id?: string
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "ingredient_form_units_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
        ]
      }
      ingredient_resolution_log: {
        Row: {
          cleaned_name: string
          confidence: string
          created_at: string
          descriptors_extracted: string[] | null
          family_id: string
          id: string
          raw_input: string
          resolved_ingredient_id: string | null
          reviewed_by_user: boolean
        }
        Insert: {
          cleaned_name: string
          confidence: string
          created_at?: string
          descriptors_extracted?: string[] | null
          family_id: string
          id?: string
          raw_input: string
          resolved_ingredient_id?: string | null
          reviewed_by_user?: boolean
        }
        Update: {
          cleaned_name?: string
          confidence?: string
          created_at?: string
          descriptors_extracted?: string[] | null
          family_id?: string
          id?: string
          raw_input?: string
          resolved_ingredient_id?: string | null
          reviewed_by_user?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "ingredient_resolution_log_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ingredient_resolution_log_resolved_ingredient_id_fkey"
            columns: ["resolved_ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
        ]
      }
      ingredients: {
        Row: {
          aisle: string | null
          canonical_name: string
          created_at: string
          default_unit: string | null
          density_g_per_ml: number | null
          family_id: string
          id: string
          name: string
          nutrition_per_100g: Json | null
          open_food_facts_barcode: string | null
          preferred_store_id: string | null
          usda_fdc_id: number | null
        }
        Insert: {
          aisle?: string | null
          canonical_name: string
          created_at?: string
          default_unit?: string | null
          density_g_per_ml?: number | null
          family_id: string
          id?: string
          name: string
          nutrition_per_100g?: Json | null
          open_food_facts_barcode?: string | null
          preferred_store_id?: string | null
          usda_fdc_id?: number | null
        }
        Update: {
          aisle?: string | null
          canonical_name?: string
          created_at?: string
          default_unit?: string | null
          density_g_per_ml?: number | null
          family_id?: string
          id?: string
          name?: string
          nutrition_per_100g?: Json | null
          open_food_facts_barcode?: string | null
          preferred_store_id?: string | null
          usda_fdc_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "ingredients_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ingredients_preferred_store_id_fkey"
            columns: ["preferred_store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      kid_birthday_events: {
        Row: {
          created_at: string
          family_id: string
          gift_planned: string | null
          host_name: string | null
          id: string
          kid_id: string | null
          notes: string | null
          party_date: string
          rsvp_status: string | null
        }
        Insert: {
          created_at?: string
          family_id: string
          gift_planned?: string | null
          host_name?: string | null
          id?: string
          kid_id?: string | null
          notes?: string | null
          party_date: string
          rsvp_status?: string | null
        }
        Update: {
          created_at?: string
          family_id?: string
          gift_planned?: string | null
          host_name?: string | null
          id?: string
          kid_id?: string | null
          notes?: string | null
          party_date?: string
          rsvp_status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "kid_birthday_events_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kid_birthday_events_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
        ]
      }
      kid_checkpoint_tasks: {
        Row: {
          checkpoint_id: string
          created_at: string
          kid_id: string
          task_id: string | null
        }
        Insert: {
          checkpoint_id: string
          created_at?: string
          kid_id: string
          task_id?: string | null
        }
        Update: {
          checkpoint_id?: string
          created_at?: string
          kid_id?: string
          task_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "kid_checkpoint_tasks_checkpoint_id_fkey"
            columns: ["checkpoint_id"]
            isOneToOne: false
            referencedRelation: "age_checkpoints"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kid_checkpoint_tasks_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kid_checkpoint_tasks_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      kid_milestones: {
        Row: {
          created_at: string
          family_id: string
          id: string
          kid_id: string
          kind: string
          logged_at: string
          milestone_type: string
          notes: string | null
          recorded_by_user_id: string | null
          source_id: string | null
          written_by: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          family_id: string
          id?: string
          kid_id: string
          kind?: string
          logged_at: string
          milestone_type: string
          notes?: string | null
          recorded_by_user_id?: string | null
          source_id?: string | null
          written_by?: string
        }
        Update: {
          created_at?: string
          family_id?: string
          id?: string
          kid_id?: string
          kind?: string
          logged_at?: string
          milestone_type?: string
          notes?: string | null
          recorded_by_user_id?: string | null
          source_id?: string | null
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "kid_milestones_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kid_milestones_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kid_milestones_recorded_by_user_id_fkey"
            columns: ["recorded_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kid_milestones_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "shared_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      kids: {
        Row: {
          birth_date: string | null
          clothing_size: string | null
          created_at: string
          family_id: string
          food_aversions: string[] | null
          food_favorites: string[] | null
          id: string
          name: string
          notes: string | null
          shoe_size: string | null
        }
        Insert: {
          birth_date?: string | null
          clothing_size?: string | null
          created_at?: string
          family_id: string
          food_aversions?: string[] | null
          food_favorites?: string[] | null
          id?: string
          name: string
          notes?: string | null
          shoe_size?: string | null
        }
        Update: {
          birth_date?: string | null
          clothing_size?: string | null
          created_at?: string
          family_id?: string
          food_aversions?: string[] | null
          food_favorites?: string[] | null
          id?: string
          name?: string
          notes?: string | null
          shoe_size?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "kids_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      maintenance: {
        Row: {
          cadence_days: number
          created_at: string
          created_by_user_id: string | null
          family_id: string
          id: string
          item: string
          last_done_at: string | null
          next_due_at: string | null
          notes: string | null
          owner_user_id: string | null
          prev_last_done_at: string | null
          start_date: string
          written_by: string
        }
        Insert: {
          cadence_days: number
          created_at?: string
          created_by_user_id?: string | null
          family_id: string
          id?: string
          item: string
          last_done_at?: string | null
          next_due_at?: string | null
          notes?: string | null
          owner_user_id?: string | null
          prev_last_done_at?: string | null
          start_date?: string
          written_by?: string
        }
        Update: {
          cadence_days?: number
          created_at?: string
          created_by_user_id?: string | null
          family_id?: string
          id?: string
          item?: string
          last_done_at?: string | null
          next_due_at?: string | null
          notes?: string | null
          owner_user_id?: string | null
          prev_last_done_at?: string | null
          start_date?: string
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "maintenance_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maintenance_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maintenance_owner_user_id_fkey"
            columns: ["owner_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      meal_log: {
        Row: {
          date: string
          family_id: string
          id: string
          ingredient_id: string | null
          kid_id: string | null
          logged_at: string
          recipe_id: string | null
          servings_consumed: number | null
          slot: string
          user_id: string | null
        }
        Insert: {
          date: string
          family_id: string
          id?: string
          ingredient_id?: string | null
          kid_id?: string | null
          logged_at?: string
          recipe_id?: string | null
          servings_consumed?: number | null
          slot: string
          user_id?: string | null
        }
        Update: {
          date?: string
          family_id?: string
          id?: string
          ingredient_id?: string | null
          kid_id?: string | null
          logged_at?: string
          recipe_id?: string | null
          servings_consumed?: number | null
          slot?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "meal_log_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meal_log_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meal_log_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meal_log_recipe_id_fkey"
            columns: ["recipe_id"]
            isOneToOne: false
            referencedRelation: "recipes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meal_log_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      meal_plan_entries: {
        Row: {
          cook_by: string | null
          cooked_status: string
          date: string
          id: string
          meal_plan_id: string
          meal_type: string
          notes: string | null
          recipe_id: string | null
          servings_planned: number | null
        }
        Insert: {
          cook_by?: string | null
          cooked_status?: string
          date: string
          id?: string
          meal_plan_id: string
          meal_type: string
          notes?: string | null
          recipe_id?: string | null
          servings_planned?: number | null
        }
        Update: {
          cook_by?: string | null
          cooked_status?: string
          date?: string
          id?: string
          meal_plan_id?: string
          meal_type?: string
          notes?: string | null
          recipe_id?: string | null
          servings_planned?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "meal_plan_entries_meal_plan_id_fkey"
            columns: ["meal_plan_id"]
            isOneToOne: false
            referencedRelation: "meal_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meal_plan_entries_recipe_id_fkey"
            columns: ["recipe_id"]
            isOneToOne: false
            referencedRelation: "recipes"
            referencedColumns: ["id"]
          },
        ]
      }
      meal_plans: {
        Row: {
          created_at: string
          family_id: string
          id: string
          week_start_date: string
        }
        Insert: {
          created_at?: string
          family_id: string
          id?: string
          week_start_date: string
        }
        Update: {
          created_at?: string
          family_id?: string
          id?: string
          week_start_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "meal_plans_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      medical_events: {
        Row: {
          created_at: string
          event_date: string
          event_type: Database["public"]["Enums"]["medical_event_type"]
          family_id: string
          id: string
          kid_id: string | null
          notes: string | null
          provider: string | null
        }
        Insert: {
          created_at?: string
          event_date: string
          event_type: Database["public"]["Enums"]["medical_event_type"]
          family_id: string
          id?: string
          kid_id?: string | null
          notes?: string | null
          provider?: string | null
        }
        Update: {
          created_at?: string
          event_date?: string
          event_type?: Database["public"]["Enums"]["medical_event_type"]
          family_id?: string
          id?: string
          kid_id?: string | null
          notes?: string | null
          provider?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "medical_events_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "medical_events_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
        ]
      }
      medications: {
        Row: {
          active: boolean
          created_at: string
          created_by_user_id: string | null
          dose: string | null
          family_id: string
          id: string
          interval_hours: number | null
          kid_id: string
          name: string
          notes: string | null
          written_by: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          created_by_user_id?: string | null
          dose?: string | null
          family_id: string
          id?: string
          interval_hours?: number | null
          kid_id: string
          name: string
          notes?: string | null
          written_by?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by_user_id?: string | null
          dose?: string | null
          family_id?: string
          id?: string
          interval_hours?: number | null
          kid_id?: string
          name?: string
          notes?: string | null
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "medications_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "medications_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "medications_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_corrections: {
        Row: {
          correction_type: string
          family_id: string
          generator_pattern: string | null
          id: string
          occurred_at: string
          recorded_at: string
          recorded_by_user_id: string | null
          resulting_fact_id: string | null
          resulting_lexicon_id: string | null
          subject_label: string | null
          what_is_true: string
          what_was_said: string
          written_by: string
        }
        Insert: {
          correction_type: string
          family_id: string
          generator_pattern?: string | null
          id?: string
          occurred_at: string
          recorded_at?: string
          recorded_by_user_id?: string | null
          resulting_fact_id?: string | null
          resulting_lexicon_id?: string | null
          subject_label?: string | null
          what_is_true: string
          what_was_said: string
          written_by?: string
        }
        Update: {
          correction_type?: string
          family_id?: string
          generator_pattern?: string | null
          id?: string
          occurred_at?: string
          recorded_at?: string
          recorded_by_user_id?: string | null
          resulting_fact_id?: string | null
          resulting_lexicon_id?: string | null
          subject_label?: string | null
          what_is_true?: string
          what_was_said?: string
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_corrections_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_corrections_recorded_by_user_id_fkey"
            columns: ["recorded_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_corrections_resulting_fact_id_fkey"
            columns: ["resulting_fact_id"]
            isOneToOne: false
            referencedRelation: "memory_facts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_corrections_resulting_fact_id_fkey"
            columns: ["resulting_fact_id"]
            isOneToOne: false
            referencedRelation: "v_memory_facts_current"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_corrections_resulting_lexicon_id_fkey"
            columns: ["resulting_lexicon_id"]
            isOneToOne: false
            referencedRelation: "memory_lexicon"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_corrections_resulting_lexicon_id_fkey"
            columns: ["resulting_lexicon_id"]
            isOneToOne: false
            referencedRelation: "v_memory_lexicon_current"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_corrections_resulting_lexicon_id_fkey"
            columns: ["resulting_lexicon_id"]
            isOneToOne: false
            referencedRelation: "v_memory_lexicon_stale"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_decisions: {
        Row: {
          context: string | null
          created_at: string
          decided_at: string
          decided_by_user_id: string | null
          decision: string
          due_at: string | null
          family_id: string
          id: string
          lifecycle_at: string | null
          lifecycle_ref: string | null
          lifecycle_state: string | null
          owner_user_id: string | null
          source: string
          source_ref: string | null
          supersedes_decision_id: string | null
          written_by: string
        }
        Insert: {
          context?: string | null
          created_at?: string
          decided_at: string
          decided_by_user_id?: string | null
          decision: string
          due_at?: string | null
          family_id: string
          id?: string
          lifecycle_at?: string | null
          lifecycle_ref?: string | null
          lifecycle_state?: string | null
          owner_user_id?: string | null
          source?: string
          source_ref?: string | null
          supersedes_decision_id?: string | null
          written_by?: string
        }
        Update: {
          context?: string | null
          created_at?: string
          decided_at?: string
          decided_by_user_id?: string | null
          decision?: string
          due_at?: string | null
          family_id?: string
          id?: string
          lifecycle_at?: string | null
          lifecycle_ref?: string | null
          lifecycle_state?: string | null
          owner_user_id?: string | null
          source?: string
          source_ref?: string | null
          supersedes_decision_id?: string | null
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_decisions_decided_by_user_id_fkey"
            columns: ["decided_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_decisions_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_decisions_owner_user_id_fkey"
            columns: ["owner_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_decisions_supersedes_decision_id_fkey"
            columns: ["supersedes_decision_id"]
            isOneToOne: false
            referencedRelation: "memory_decisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_decisions_supersedes_decision_id_fkey"
            columns: ["supersedes_decision_id"]
            isOneToOne: false
            referencedRelation: "v_memory_decisions_open"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_facts: {
        Row: {
          assertion_type: string
          certainty: string
          fact_json: Json | null
          fact_key: string
          fact_value: string | null
          family_id: string
          id: string
          note: string | null
          observed_at: string
          recorded_at: string
          recorded_by_user_id: string | null
          source: string
          source_ref: string | null
          subject_id: string | null
          subject_label: string
          subject_type: string
          written_by: string
        }
        Insert: {
          assertion_type?: string
          certainty?: string
          fact_json?: Json | null
          fact_key: string
          fact_value?: string | null
          family_id: string
          id?: string
          note?: string | null
          observed_at: string
          recorded_at?: string
          recorded_by_user_id?: string | null
          source?: string
          source_ref?: string | null
          subject_id?: string | null
          subject_label: string
          subject_type: string
          written_by?: string
        }
        Update: {
          assertion_type?: string
          certainty?: string
          fact_json?: Json | null
          fact_key?: string
          fact_value?: string | null
          family_id?: string
          id?: string
          note?: string | null
          observed_at?: string
          recorded_at?: string
          recorded_by_user_id?: string | null
          source?: string
          source_ref?: string | null
          subject_id?: string | null
          subject_label?: string
          subject_type?: string
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_facts_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_facts_recorded_by_user_id_fkey"
            columns: ["recorded_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_lexicon: {
        Row: {
          confirmed_by_user_id: string | null
          created_at: string
          family_id: string
          id: string
          last_confirmed_at: string
          means: string
          never_assume: string | null
          scope: string | null
          supersedes_id: string | null
          term: string
          why_it_matters: string | null
          written_by: string
        }
        Insert: {
          confirmed_by_user_id?: string | null
          created_at?: string
          family_id: string
          id?: string
          last_confirmed_at: string
          means: string
          never_assume?: string | null
          scope?: string | null
          supersedes_id?: string | null
          term: string
          why_it_matters?: string | null
          written_by?: string
        }
        Update: {
          confirmed_by_user_id?: string | null
          created_at?: string
          family_id?: string
          id?: string
          last_confirmed_at?: string
          means?: string
          never_assume?: string | null
          scope?: string | null
          supersedes_id?: string | null
          term?: string
          why_it_matters?: string | null
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_lexicon_confirmed_by_user_id_fkey"
            columns: ["confirmed_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_lexicon_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_lexicon_supersedes_id_fkey"
            columns: ["supersedes_id"]
            isOneToOne: false
            referencedRelation: "memory_lexicon"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_lexicon_supersedes_id_fkey"
            columns: ["supersedes_id"]
            isOneToOne: false
            referencedRelation: "v_memory_lexicon_current"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_lexicon_supersedes_id_fkey"
            columns: ["supersedes_id"]
            isOneToOne: false
            referencedRelation: "v_memory_lexicon_stale"
            referencedColumns: ["id"]
          },
        ]
      }
      pantry_items: {
        Row: {
          amount: number | null
          created_at: string
          expires_on: string | null
          family_id: string
          id: string
          ingredient_id: string
          unit: string | null
          updated_at: string
        }
        Insert: {
          amount?: number | null
          created_at?: string
          expires_on?: string | null
          family_id: string
          id?: string
          ingredient_id: string
          unit?: string | null
          updated_at?: string
        }
        Update: {
          amount?: number | null
          created_at?: string
          expires_on?: string | null
          family_id?: string
          id?: string
          ingredient_id?: string
          unit?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pantry_items_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pantry_items_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
        ]
      }
      person_nutrition_targets: {
        Row: {
          created_at: string
          daily_kcal_target: number | null
          family_id: string
          id: string
          kid_id: string | null
          macro_split: Json | null
          micronutrient_targets: Json | null
          notes: string | null
          start_date: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          daily_kcal_target?: number | null
          family_id: string
          id?: string
          kid_id?: string | null
          macro_split?: Json | null
          micronutrient_targets?: Json | null
          notes?: string | null
          start_date: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          daily_kcal_target?: number | null
          family_id?: string
          id?: string
          kid_id?: string | null
          macro_split?: Json | null
          micronutrient_targets?: Json | null
          notes?: string | null
          start_date?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "person_nutrition_targets_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "person_nutrition_targets_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "person_nutrition_targets_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      push_log: {
        Row: {
          body: string | null
          created_at: string
          error: string | null
          family_id: string
          id: string
          kind: string
          ref: string
          sent_at: string | null
          status: string
          subscription_id: string
          title: string
          url: string | null
        }
        Insert: {
          body?: string | null
          created_at?: string
          error?: string | null
          family_id: string
          id?: string
          kind: string
          ref: string
          sent_at?: string | null
          status?: string
          subscription_id: string
          title: string
          url?: string | null
        }
        Update: {
          body?: string | null
          created_at?: string
          error?: string | null
          family_id?: string
          id?: string
          kind?: string
          ref?: string
          sent_at?: string | null
          status?: string
          subscription_id?: string
          title?: string
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "push_log_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "push_log_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "push_subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          family_id: string
          id: string
          p256dh: string
          user_id: string
        }
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          family_id: string
          id?: string
          p256dh: string
          user_id?: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          family_id?: string
          id?: string
          p256dh?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "push_subscriptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      receipt_items: {
        Row: {
          amount: number | null
          id: string
          mapped_ingredient_id: string | null
          name: string
          price_cents: number | null
          receipt_id: string
          unit: string | null
        }
        Insert: {
          amount?: number | null
          id?: string
          mapped_ingredient_id?: string | null
          name: string
          price_cents?: number | null
          receipt_id: string
          unit?: string | null
        }
        Update: {
          amount?: number | null
          id?: string
          mapped_ingredient_id?: string | null
          name?: string
          price_cents?: number | null
          receipt_id?: string
          unit?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "receipt_items_mapped_ingredient_id_fkey"
            columns: ["mapped_ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "receipt_items_receipt_id_fkey"
            columns: ["receipt_id"]
            isOneToOne: false
            referencedRelation: "receipts"
            referencedColumns: ["id"]
          },
        ]
      }
      receipts: {
        Row: {
          created_at: string
          created_by_user_id: string | null
          family_id: string
          id: string
          image_url: string
          parsed_at: string | null
          purchased_at: string | null
          store_id: string | null
          total_cents: number | null
        }
        Insert: {
          created_at?: string
          created_by_user_id?: string | null
          family_id: string
          id?: string
          image_url: string
          parsed_at?: string | null
          purchased_at?: string | null
          store_id?: string | null
          total_cents?: number | null
        }
        Update: {
          created_at?: string
          created_by_user_id?: string | null
          family_id?: string
          id?: string
          image_url?: string
          parsed_at?: string | null
          purchased_at?: string | null
          store_id?: string | null
          total_cents?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "receipts_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "receipts_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "receipts_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      recipe_ingredients: {
        Row: {
          amount: number | null
          ingredient_id: string
          notes: string | null
          recipe_id: string
          unit: string | null
        }
        Insert: {
          amount?: number | null
          ingredient_id: string
          notes?: string | null
          recipe_id: string
          unit?: string | null
        }
        Update: {
          amount?: number | null
          ingredient_id?: string
          notes?: string | null
          recipe_id?: string
          unit?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "recipe_ingredients_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recipe_ingredients_recipe_id_fkey"
            columns: ["recipe_id"]
            isOneToOne: false
            referencedRelation: "recipes"
            referencedColumns: ["id"]
          },
        ]
      }
      recipes: {
        Row: {
          cook_time_min: number | null
          created_at: string
          created_by_user_id: string | null
          cuisine: string | null
          description: string | null
          family_id: string
          id: string
          instructions: string | null
          last_cooked_at: string | null
          notes: string | null
          prep_time_min: number | null
          rotation_status: string | null
          servings: number | null
          source_id: string | null
          source_image: string | null
          source_url: string | null
          tags: string[] | null
          times_cooked: number
          title: string
          written_by: string
        }
        ComputedFields: never
        Insert: {
          cook_time_min?: number | null
          created_at?: string
          created_by_user_id?: string | null
          cuisine?: string | null
          description?: string | null
          family_id: string
          id?: string
          instructions?: string | null
          last_cooked_at?: string | null
          notes?: string | null
          prep_time_min?: number | null
          rotation_status?: string | null
          servings?: number | null
          source_id?: string | null
          source_image?: string | null
          source_url?: string | null
          tags?: string[] | null
          times_cooked?: number
          title: string
          written_by?: string
        }
        Update: {
          cook_time_min?: number | null
          created_at?: string
          created_by_user_id?: string | null
          cuisine?: string | null
          description?: string | null
          family_id?: string
          id?: string
          instructions?: string | null
          last_cooked_at?: string | null
          notes?: string | null
          prep_time_min?: number | null
          rotation_status?: string | null
          servings?: number | null
          source_id?: string | null
          source_image?: string | null
          source_url?: string | null
          tags?: string[] | null
          times_cooked?: number
          title?: string
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "recipes_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recipes_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recipes_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "shared_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      reimbursements: {
        Row: {
          amount_cents: number
          created_at: string
          expense_ids: string[] | null
          family_id: string
          from_user_id: string
          id: string
          settled_at: string | null
          status: string
          to_user_id: string
        }
        Insert: {
          amount_cents: number
          created_at?: string
          expense_ids?: string[] | null
          family_id: string
          from_user_id: string
          id?: string
          settled_at?: string | null
          status?: string
          to_user_id: string
        }
        Update: {
          amount_cents?: number
          created_at?: string
          expense_ids?: string[] | null
          family_id?: string
          from_user_id?: string
          id?: string
          settled_at?: string | null
          status?: string
          to_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "reimbursements_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reimbursements_from_user_id_fkey"
            columns: ["from_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reimbursements_to_user_id_fkey"
            columns: ["to_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      reminder_log: {
        Row: {
          channel: string
          due_on: string
          external_ref: string | null
          family_id: string
          id: string
          sent_at: string
          source_id: string
          source_table: string
        }
        Insert: {
          channel: string
          due_on: string
          external_ref?: string | null
          family_id: string
          id?: string
          sent_at?: string
          source_id: string
          source_table: string
        }
        Update: {
          channel?: string
          due_on?: string
          external_ref?: string | null
          family_id?: string
          id?: string
          sent_at?: string
          source_id?: string
          source_table?: string
        }
        Relationships: [
          {
            foreignKeyName: "reminder_log_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      schedule_entries: {
        Row: {
          assigned_to_user_id: string | null
          created_at: string
          date: string
          duty_type: string
          family_id: string
          id: string
          notes: string | null
        }
        Insert: {
          assigned_to_user_id?: string | null
          created_at?: string
          date: string
          duty_type: string
          family_id: string
          id?: string
          notes?: string | null
        }
        Update: {
          assigned_to_user_id?: string | null
          created_at?: string
          date?: string
          duty_type?: string
          family_id?: string
          id?: string
          notes?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "schedule_entries_assigned_to_user_id_fkey"
            columns: ["assigned_to_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "schedule_entries_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      schedule_blocks: {
        Row: {
          all_day: boolean
          calendar: string | null
          created_at: string
          created_by: string | null
          ends_at: string
          external_id: string | null
          family_id: string
          id: string
          kind: string
          label: string | null
          person_user_id: string | null
          source: string
          starts_at: string
          written_by: string
        }
        ComputedFields: never
        Insert: {
          all_day?: boolean
          calendar?: string | null
          created_at?: string
          created_by?: string | null
          ends_at: string
          external_id?: string | null
          family_id: string
          id?: string
          kind?: string
          label?: string | null
          person_user_id?: string | null
          source: string
          starts_at: string
          written_by?: string
        }
        Update: {
          all_day?: boolean
          calendar?: string | null
          created_at?: string
          created_by?: string | null
          ends_at?: string
          external_id?: string | null
          family_id?: string
          id?: string
          kind?: string
          label?: string | null
          person_user_id?: string | null
          source?: string
          starts_at?: string
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "schedule_blocks_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "schedule_blocks_person_user_id_fkey"
            columns: ["person_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      schedule_imports: {
        Row: {
          blocks: number
          created_by: string | null
          family_id: string
          id: string
          imported_at: string
          person_user_id: string | null
          range_from: string
          range_to: string
          source: string
        }
        ComputedFields: never
        Insert: {
          blocks?: number
          created_by?: string | null
          family_id: string
          id?: string
          imported_at?: string
          person_user_id?: string | null
          range_from: string
          range_to: string
          source: string
        }
        Update: {
          blocks?: number
          created_by?: string | null
          family_id?: string
          id?: string
          imported_at?: string
          person_user_id?: string | null
          range_from?: string
          range_to?: string
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "schedule_imports_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "schedule_imports_person_user_id_fkey"
            columns: ["person_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      seasonal_checklists: {
        Row: {
          completed_at: string | null
          created_at: string
          due_by_date: string | null
          family_id: string
          id: string
          item_text: string
          season: string
          status: Database["public"]["Enums"]["checklist_status"]
        }
        Insert: {
          completed_at?: string | null
          created_at?: string
          due_by_date?: string | null
          family_id: string
          id?: string
          item_text: string
          season: string
          status?: Database["public"]["Enums"]["checklist_status"]
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          due_by_date?: string | null
          family_id?: string
          id?: string
          item_text?: string
          season?: string
          status?: Database["public"]["Enums"]["checklist_status"]
        }
        Relationships: [
          {
            foreignKeyName: "seasonal_checklists_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      shared_sources: {
        Row: {
          author: string | null
          caption: string | null
          created_at: string
          credits_spent: number
          duration_s: number | null
          extraction_path: string | null
          family_id: string
          id: string
          language: string | null
          platform: string
          shared_at: string
          shared_by_user_id: string | null
          title: string | null
          transcript: string | null
          updated_at: string
          url: string
          weak_points: string | null
          written_by: string
        }
        ComputedFields: never
        Insert: {
          author?: string | null
          caption?: string | null
          created_at?: string
          credits_spent?: number
          duration_s?: number | null
          extraction_path?: string | null
          family_id: string
          id?: string
          language?: string | null
          platform?: string
          shared_at?: string
          shared_by_user_id?: string | null
          title?: string | null
          transcript?: string | null
          updated_at?: string
          url: string
          weak_points?: string | null
          written_by?: string
        }
        Update: {
          author?: string | null
          caption?: string | null
          created_at?: string
          credits_spent?: number
          duration_s?: number | null
          extraction_path?: string | null
          family_id?: string
          id?: string
          language?: string | null
          platform?: string
          shared_at?: string
          shared_by_user_id?: string | null
          title?: string | null
          transcript?: string | null
          updated_at?: string
          url?: string
          weak_points?: string | null
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "shared_sources_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shared_sources_shared_by_user_id_fkey"
            columns: ["shared_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_briefs: {
        Row: {
          content: string
          generated_at: string
          id: string
          shift_id: string
        }
        Insert: {
          content: string
          generated_at?: string
          id?: string
          shift_id: string
        }
        Update: {
          content?: string
          generated_at?: string
          id?: string
          shift_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shift_briefs_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "caregiver_shifts"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_recaps: {
        Row: {
          id: string
          shift_id: string
          structured_log: Json | null
          submitted_at: string
          transcription: string | null
          voice_url: string | null
        }
        Insert: {
          id?: string
          shift_id: string
          structured_log?: Json | null
          submitted_at?: string
          transcription?: string | null
          voice_url?: string | null
        }
        Update: {
          id?: string
          shift_id?: string
          structured_log?: Json | null
          submitted_at?: string
          transcription?: string | null
          voice_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "shift_recaps_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "caregiver_shifts"
            referencedColumns: ["id"]
          },
        ]
      }
      stores: {
        Row: {
          created_at: string
          family_id: string
          id: string
          name: string
        }
        Insert: {
          created_at?: string
          family_id: string
          id?: string
          name: string
        }
        Update: {
          created_at?: string
          family_id?: string
          id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "stores_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      tasks: {
        Row: {
          completed_at: string | null
          created_at: string
          created_by_user_id: string | null
          description: string | null
          due_at: string | null
          family_id: string
          id: string
          owner_user_id: string | null
          remind_at: string | null
          source_capture_id: string | null
          status: Database["public"]["Enums"]["task_status"]
          title: string
          written_by: string
        }
        Insert: {
          completed_at?: string | null
          created_at?: string
          created_by_user_id?: string | null
          description?: string | null
          due_at?: string | null
          family_id: string
          id?: string
          owner_user_id?: string | null
          remind_at?: string | null
          source_capture_id?: string | null
          status?: Database["public"]["Enums"]["task_status"]
          title: string
          written_by?: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          created_by_user_id?: string | null
          description?: string | null
          due_at?: string | null
          family_id?: string
          id?: string
          owner_user_id?: string | null
          remind_at?: string | null
          source_capture_id?: string | null
          status?: Database["public"]["Enums"]["task_status"]
          title?: string
          written_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "tasks_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_owner_user_id_fkey"
            columns: ["owner_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_source_capture_id_fkey"
            columns: ["source_capture_id"]
            isOneToOne: false
            referencedRelation: "captures"
            referencedColumns: ["id"]
          },
        ]
      }
      trip_packing_items: {
        Row: {
          id: string
          item: string
          notes: string | null
          owner_user_id: string | null
          packed: boolean
          trip_id: string
        }
        Insert: {
          id?: string
          item: string
          notes?: string | null
          owner_user_id?: string | null
          packed?: boolean
          trip_id: string
        }
        Update: {
          id?: string
          item?: string
          notes?: string | null
          owner_user_id?: string | null
          packed?: boolean
          trip_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "trip_packing_items_owner_user_id_fkey"
            columns: ["owner_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trip_packing_items_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
        ]
      }
      trips: {
        Row: {
          created_at: string
          destination: string
          end_date: string
          family_id: string
          id: string
          notes: string | null
          start_date: string
        }
        Insert: {
          created_at?: string
          destination: string
          end_date: string
          family_id: string
          id?: string
          notes?: string | null
          start_date: string
        }
        Update: {
          created_at?: string
          destination?: string
          end_date?: string
          family_id?: string
          id?: string
          notes?: string | null
          start_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "trips_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      users: {
        Row: {
          avatar_url: string | null
          created_at: string
          email: string
          full_name: string | null
          id: string
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          email: string
          full_name?: string | null
          id: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          email?: string
          full_name?: string | null
          id?: string
        }
        Relationships: []
      }
      vendor_services: {
        Row: {
          cost_cents: number | null
          created_at: string
          id: string
          notes: string | null
          service_date: string
          vendor_id: string
        }
        Insert: {
          cost_cents?: number | null
          created_at?: string
          id?: string
          notes?: string | null
          service_date: string
          vendor_id: string
        }
        Update: {
          cost_cents?: number | null
          created_at?: string
          id?: string
          notes?: string | null
          service_date?: string
          vendor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vendor_services_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
      vendors: {
        Row: {
          category: string | null
          created_at: string
          email: string | null
          family_id: string
          id: string
          last_used_at: string | null
          name: string
          notes: string | null
          phone: string | null
          rating: number | null
          website: string | null
        }
        Insert: {
          category?: string | null
          created_at?: string
          email?: string | null
          family_id: string
          id?: string
          last_used_at?: string | null
          name: string
          notes?: string | null
          phone?: string | null
          rating?: number | null
          website?: string | null
        }
        Update: {
          category?: string | null
          created_at?: string
          email?: string | null
          family_id?: string
          id?: string
          last_used_at?: string | null
          name?: string
          notes?: string | null
          phone?: string | null
          rating?: number | null
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "vendors_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: FinanceViews & {
      grocery_backfill_review: {
        Row: {
          confidence: string | null
          id: string | null
          name: string | null
          proposed_ingredient_id: string | null
          proposed_match: string | null
          quantity: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ingredient_resolution_log_resolved_ingredient_id_fkey"
            columns: ["proposed_ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
        ]
      }
      v_baby_today: {
        Row: {
          count_today: number | null
          event_type: string | null
          family_id: string | null
          in_progress: number | null
          kid_id: string | null
          last_at: string | null
          total_minutes: number | null
        }
        Relationships: [
          {
            foreignKeyName: "baby_events_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "baby_events_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
        ]
      }
      v_care_medication_status: {
        Row: {
          active: boolean | null
          created_at: string | null
          dose: string | null
          family_id: string | null
          id: string | null
          interval_hours: number | null
          last_dose_at: string | null
          name: string | null
          next_due_at: string | null
          notes: string | null
          person_name: string | null
          person_user_id: string | null
          purpose: string | null
        }
        Relationships: [
          {
            foreignKeyName: "care_medications_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "care_medications_person_user_id_fkey"
            columns: ["person_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      v_contractions_recent: {
        Row: {
          duration_s: number | null
          ended_at: string | null
          family_id: string | null
          id: string | null
          in_progress: boolean | null
          since_prev_s: number | null
          started_at: string | null
        }
        Relationships: [
          {
            foreignKeyName: "baby_events_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      v_family_memory: {
        Row: {
          as_of: string | null
          detail: string | null
          family_id: string | null
          kind: string | null
          needs_attention: boolean | null
          source_id: string | null
          source_table: string | null
          statement: string | null
          subject: string | null
        }
        Relationships: []
      }
      v_medication_status: {
        Row: {
          active: boolean | null
          created_at: string | null
          dose: string | null
          family_id: string | null
          id: string | null
          interval_hours: number | null
          kid_id: string | null
          kid_name: string | null
          last_dose_at: string | null
          name: string | null
          next_due_at: string | null
          notes: string | null
        }
        Relationships: [
          {
            foreignKeyName: "medications_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "medications_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
        ]
      }
      v_memory_decisions_open: {
        Row: {
          age: string | null
          context: string | null
          created_at: string | null
          decided_at: string | null
          decided_by_user_id: string | null
          decision: string | null
          due_at: string | null
          family_id: string | null
          id: string | null
          lifecycle_at: string | null
          lifecycle_ref: string | null
          lifecycle_state: string | null
          overdue: boolean | null
          owner_user_id: string | null
          source: string | null
          source_ref: string | null
          supersedes_decision_id: string | null
        }
        Insert: {
          age?: never
          context?: string | null
          created_at?: string | null
          decided_at?: string | null
          decided_by_user_id?: string | null
          decision?: string | null
          due_at?: string | null
          family_id?: string | null
          id?: string | null
          lifecycle_at?: string | null
          lifecycle_ref?: string | null
          lifecycle_state?: string | null
          overdue?: never
          owner_user_id?: string | null
          source?: string | null
          source_ref?: string | null
          supersedes_decision_id?: string | null
        }
        Update: {
          age?: never
          context?: string | null
          created_at?: string | null
          decided_at?: string | null
          decided_by_user_id?: string | null
          decision?: string | null
          due_at?: string | null
          family_id?: string | null
          id?: string | null
          lifecycle_at?: string | null
          lifecycle_ref?: string | null
          lifecycle_state?: string | null
          overdue?: never
          owner_user_id?: string | null
          source?: string | null
          source_ref?: string | null
          supersedes_decision_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "memory_decisions_decided_by_user_id_fkey"
            columns: ["decided_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_decisions_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_decisions_owner_user_id_fkey"
            columns: ["owner_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_decisions_supersedes_decision_id_fkey"
            columns: ["supersedes_decision_id"]
            isOneToOne: false
            referencedRelation: "memory_decisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_decisions_supersedes_decision_id_fkey"
            columns: ["supersedes_decision_id"]
            isOneToOne: false
            referencedRelation: "v_memory_decisions_open"
            referencedColumns: ["id"]
          },
        ]
      }
      v_memory_facts_current: {
        Row: {
          assertion_type: string | null
          certainty: string | null
          fact_json: Json | null
          fact_key: string | null
          fact_value: string | null
          family_id: string | null
          id: string | null
          note: string | null
          observed_at: string | null
          recorded_at: string | null
          recorded_by_user_id: string | null
          source: string | null
          source_ref: string | null
          subject_id: string | null
          subject_label: string | null
          subject_type: string | null
        }
        Relationships: [
          {
            foreignKeyName: "memory_facts_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_facts_recorded_by_user_id_fkey"
            columns: ["recorded_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      v_memory_lexicon_current: {
        Row: {
          confirmed_by_user_id: string | null
          created_at: string | null
          family_id: string | null
          id: string | null
          last_confirmed_at: string | null
          means: string | null
          needs_reconfirm: boolean | null
          never_assume: string | null
          scope: string | null
          supersedes_id: string | null
          term: string | null
          why_it_matters: string | null
        }
        Insert: {
          confirmed_by_user_id?: string | null
          created_at?: string | null
          family_id?: string | null
          id?: string | null
          last_confirmed_at?: string | null
          means?: string | null
          needs_reconfirm?: never
          never_assume?: string | null
          scope?: string | null
          supersedes_id?: string | null
          term?: string | null
          why_it_matters?: string | null
        }
        Update: {
          confirmed_by_user_id?: string | null
          created_at?: string | null
          family_id?: string | null
          id?: string | null
          last_confirmed_at?: string | null
          means?: string | null
          needs_reconfirm?: never
          never_assume?: string | null
          scope?: string | null
          supersedes_id?: string | null
          term?: string | null
          why_it_matters?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "memory_lexicon_confirmed_by_user_id_fkey"
            columns: ["confirmed_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_lexicon_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_lexicon_supersedes_id_fkey"
            columns: ["supersedes_id"]
            isOneToOne: false
            referencedRelation: "memory_lexicon"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_lexicon_supersedes_id_fkey"
            columns: ["supersedes_id"]
            isOneToOne: false
            referencedRelation: "v_memory_lexicon_current"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_lexicon_supersedes_id_fkey"
            columns: ["supersedes_id"]
            isOneToOne: false
            referencedRelation: "v_memory_lexicon_stale"
            referencedColumns: ["id"]
          },
        ]
      }
      v_memory_lexicon_stale: {
        Row: {
          confirmed_by_user_id: string | null
          created_at: string | null
          family_id: string | null
          id: string | null
          last_confirmed_at: string | null
          means: string | null
          needs_reconfirm: boolean | null
          never_assume: string | null
          scope: string | null
          supersedes_id: string | null
          term: string | null
          why_it_matters: string | null
        }
        Insert: {
          confirmed_by_user_id?: string | null
          created_at?: string | null
          family_id?: string | null
          id?: string | null
          last_confirmed_at?: string | null
          means?: string | null
          needs_reconfirm?: never
          never_assume?: string | null
          scope?: string | null
          supersedes_id?: string | null
          term?: string | null
          why_it_matters?: string | null
        }
        Update: {
          confirmed_by_user_id?: string | null
          created_at?: string | null
          family_id?: string | null
          id?: string | null
          last_confirmed_at?: string | null
          means?: string | null
          needs_reconfirm?: never
          never_assume?: string | null
          scope?: string | null
          supersedes_id?: string | null
          term?: string | null
          why_it_matters?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "memory_lexicon_confirmed_by_user_id_fkey"
            columns: ["confirmed_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_lexicon_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_lexicon_supersedes_id_fkey"
            columns: ["supersedes_id"]
            isOneToOne: false
            referencedRelation: "memory_lexicon"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_lexicon_supersedes_id_fkey"
            columns: ["supersedes_id"]
            isOneToOne: false
            referencedRelation: "v_memory_lexicon_current"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_lexicon_supersedes_id_fkey"
            columns: ["supersedes_id"]
            isOneToOne: false
            referencedRelation: "v_memory_lexicon_stale"
            referencedColumns: ["id"]
          },
        ]
      }
      v_reminders_pending: {
        Row: {
          bucket: string | null
          days_until: number | null
          detail: string | null
          due_on: string | null
          family_id: string | null
          item: string | null
          kind: string | null
          owner_user_id: string | null
          recurring: boolean | null
          source_id: string | null
          source_table: string | null
        }
        Relationships: []
      }
      v_whats_due: {
        Row: {
          bucket: string | null
          days_until: number | null
          detail: string | null
          due_on: string | null
          family_id: string | null
          item: string | null
          kind: string | null
          owner_user_id: string | null
          recurring: boolean | null
          source_id: string | null
          source_table: string | null
        }
        Relationships: []
      }
    }
    Functions: FinanceFunctions & {
      fn_accept_invite: { Args: { p_token: string }; Returns: string }
      fn_age_engine_sync: { Args: never; Returns: number }
      fn_approve_email_draft: {
        Args: { p_id: string; p_seen_updated_at: string }
        Returns: string
      }
      fn_baby_log: {
        Args: {
          p_at?: string
          p_client_ref?: string
          p_event_type: string
          p_family_id: string
          p_kid_id?: string
          p_note?: string
          p_payload?: Json
        }
        Returns: string
      }
      fn_baby_toggle: {
        Args: {
          p_at?: string
          p_client_ref?: string
          p_event_type: string
          p_family_id: string
          p_kid_id?: string
          p_payload?: Json
        }
        Returns: {
          ended_at: string
          event_type: string
          id: string
          started_at: string
          state: string
        }[]
      }
      fn_baby_update: {
        Args: {
          p_ended_at?: string
          p_id: string
          p_note?: string
          p_payload?: Json
          p_started_at?: string
        }
        Returns: {
          created_at: string
          ended_at: string | null
          event_type: string
          family_id: string
          id: string
          kid_id: string | null
          logged_by_user_id: string | null
          note: string | null
          payload: Json
          source: string
          started_at: string
          written_by: string
        }
        SetofOptions: {
          from: "*"
          to: "baby_events"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_brief_line: { Args: { p_family_id: string }; Returns: string }
      fn_chore_done: {
        Args: { p_chore_id: string; p_done_on?: string }
        Returns: {
          done_on: string
          item: string
          next_due_at: string
        }[]
      }
      fn_chore_undo: {
        Args: { p_chore_id: string }
        Returns: {
          item: string
          last_done_at: string
          next_due_at: string
        }[]
      }
      fn_create_family_and_claim: {
        Args: { p_city?: string; p_name: string; p_timezone?: string }
        Returns: string
      }
      fn_family_brief: { Args: { p_family_id: string }; Returns: Json }
      fn_grocery_upsert: {
        Args: {
          p_family_id: string
          p_ingredient_id: string
          p_qty_unit: string
          p_qty_value: number
          p_raw_name?: string
          p_source_capture_id?: string
          p_store_id: string
        }
        Returns: {
          action: string
          grocery_item_id: string
        }[]
      }
      fn_ingredient_fuzzy_search: {
        Args: { p_family_id: string; p_name: string; p_threshold?: number }
        Returns: {
          canonical_name: string
          id: string
          sim: number
        }[]
      }
      fn_memory_recall: {
        Args: { p_limit?: number; p_query: string; target_family_id: string }
        Returns: {
          as_of: string
          detail: string
          kind: string
          needs_attention: boolean
          score: number
          source_id: string
          source_table: string
          statement: string
          subject: string
        }[]
      }
      fn_push_ack: {
        Args: { p_results: Json; p_secret: string }
        Returns: undefined
      }
      fn_push_outbox: { Args: { p_secret: string }; Returns: Json }
      fn_restore: { Args: { p_trash_id: string }; Returns: string }
      fn_share_create: {
        Args: {
          p_family_id: string
          p_hours?: number
          p_label: string
          p_scope: string
          p_shift_id?: string
        }
        Returns: {
          expires_at: string
          token: string
        }[]
      }
      fn_share_read: {
        Args: { p_token: string }
        Returns: {
          duration_s: number
          ended_at: string
          label: string
          scope: string
          since_prev_s: number
          started_at: string
        }[]
      }
      fn_share_read_shift: {
        Args: { p_token: string }
        Returns: {
          brief_content: string
          brief_generated_at: string
          caregiver_name: string
          caregiver_role: string
          end_at: string
          kid_names: string[]
          label: string
          recap_submitted_at: string
          recap_transcription: string
          start_at: string
        }[]
      }
      fn_share_revoke: { Args: { p_id: string }; Returns: boolean }
      fn_share_submit_recap: {
        Args: { p_text: string; p_token: string }
        Returns: string
      }
      fn_skill_get_monthly_spend: {
        Args: { target_family_id: string }
        Returns: number
      }
      fn_skill_record_usage: {
        Args: {
          p_cost_cents: number
          p_input_tokens: number
          p_model: string
          p_output_tokens: number
          p_skill_name: string
          target_family_id: string
          target_user_id: string
        }
        Returns: string
      }
      fn_skill_update_diagnostics: {
        Args: {
          p_error_message?: string
          p_response_preview?: string
          p_usage_id: string
        }
        Returns: undefined
      }
      fn_replace_schedule_blocks: {
        Args: {
          p_blocks: Json
          p_family_id: string
          p_from: string
          p_person: string
          p_source: string
          p_to: string
          p_written_by?: string
        }
        Returns: number
      }
      fn_soft_delete: {
        Args: { p_row_id: string; p_table: string }
        Returns: string
      }
      fn_task_done: {
        Args: { p_task_id: string }
        Returns: {
          completed_at: string
          status: string
          title: string
        }[]
      }
      fn_task_undo: {
        Args: { p_task_id: string }
        Returns: {
          status: string
          title: string
        }[]
      }
      fn_user_in_family: {
        Args: { target_family_id: string }
        Returns: boolean
      }
      show_limit: { Args: never; Returns: number }
      show_trgm: { Args: { "": string }; Returns: string[] }
    }
    Enums: {
      caregiver_role: "nanny" | "grandparent" | "daycare" | "au_pair" | "other"
      checklist_status: "open" | "done" | "na"
      medical_event_type:
        | "checkup"
        | "illness"
        | "vaccine"
        | "question"
        | "other"
      task_status: "open" | "in_progress" | "done" | "cancelled"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      caregiver_role: ["nanny", "grandparent", "daycare", "au_pair", "other"],
      checklist_status: ["open", "done", "na"],
      medical_event_type: [
        "checkup",
        "illness",
        "vaccine",
        "question",
        "other",
      ],
      task_status: ["open", "in_progress", "done", "cancelled"],
    },
  },
} as const

// ─── BEGIN finance (hand-written; Track B, finance-server) ────────────────────
// Hand-written from docs/finance/CONTRACT.md and the finance-schema branch's migration
// (checked against it), because migration
// 20261209170000_finance ships unapplied, so `supabase gen types` cannot
// see it yet. Hooked into Database above as `FinanceTables & {`, `FinanceViews & {`
// and `FinanceFunctions & {`. When types are regenerated from a database that has
// the migration, delete this whole block and those three `Finance* &` prefixes.

type FinTable<R, Req extends keyof R> = {
  Row: R
  Insert: Pick<R, Req> & Partial<Omit<R, Req>>
  Update: Partial<R>
  Relationships: []
}

type FinEnrollmentRow = {
  id: string
  family_id: string
  linked_by_user_id: string | null
  owner_label: string
  provider: string
  provider_enrollment_id: string
  institution_name: string | null
  vault_secret_id: string
  status: string
  last_synced_at: string | null
  last_error: string | null
  created_at: string
}
type FinAccountRow = {
  id: string
  family_id: string
  enrollment_id: string | null
  provider_account_id: string
  name: string
  institution_name: string | null
  type: string
  subtype: string | null
  last_four: string | null
  owner_label: string
  status: string
  balance_cents: number | null
  balance_as_of: string | null
  created_at: string
}
type FinPurchaseRow = {
  id: string
  family_id: string
  merchant: string
  order_number: string | null
  item: string
  amount_cents: number | null
  ordered_on: string | null
  delivered_on: string | null
  return_by: string | null
  return_by_estimated: boolean
  status: "open" | "returning" | "returned" | "refunded" | "kept"
  group_key: string | null
  transaction_id: string | null
  note: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

type MemoryPageRow = {
  id: string
  family_id: string
  slug: string
  title: string
  kind: "goal" | "habit" | "routine" | "preference" | "person" | "principle" | "plan" | "topic"
  status: "active" | "retired"
  body: string
  links: string[]
  version: number
  change_note: string | null
  written_by: string
  author_user: string | null
  created_at: string
}

type FinSheetSnapshotRow = {
  id: string
  family_id: string
  sheet_id: string
  tab: string
  payload: Json
  taken_at: string
  written_by: string
}

type FinGroupRow = {
  family_id: string
  key: string
  label: string
  is_household: boolean
  is_excluded: boolean
  monthly_limit_cents: number | null
  sort: number
}
type FinRuleRow = {
  id: string
  family_id: string
  priority: number
  match_text: string
  owner_label: string | null
  account_type: string | null
  amount_cents: number | null
  group_key: string
  note: string | null
  created_at: string
}
type FinTransactionRow = {
  id: string
  family_id: string
  account_id: string
  provider_txn_id: string
  posted_on: string
  amount_cents: number
  description: string
  counterparty: string | null
  provider_category: string | null
  status: string
  group_key: string | null
  group_source: string | null
  source: string
  import_batch_id: string | null
  created_at: string
  updated_at: string
}
type FinDebtRow = {
  id: string
  family_id: string
  name: string
  kind: string
  owner_label: string
  account_id: string | null
  apr_bps: number | null
  min_payment_cents: number | null
  due_day: number | null
  credit_limit_cents: number | null
  is_active: boolean
  created_at: string
}
type FinDebtSnapshotRow = {
  id: string
  family_id: string
  debt_id: string
  as_of: string
  balance_cents: number
  source: string
}
type FinBillRow = {
  id: string
  family_id: string
  name: string
  owner_label: string
  amount_cents: number | null
  due_day: number
  autopay: boolean
  pay_from_account_id: string | null
  debt_id: string | null
  match_text: string | null
  is_active: boolean
}
type FinImportBatchRow = {
  id: string
  family_id: string
  imported_by_user_id: string | null
  source: string
  file_name: string | null
  row_count: number
  created_at: string
}

type FinView<R> = { Row: { [K in keyof R]: R[K] | null }; Relationships: [] }

export type FinanceTables = {
  fin_enrollments: FinTable<FinEnrollmentRow, "family_id" | "owner_label" | "provider_enrollment_id" | "vault_secret_id">
  fin_accounts: FinTable<FinAccountRow, "family_id" | "provider_account_id" | "name" | "type" | "owner_label">
  fin_groups: FinTable<FinGroupRow, "family_id" | "key" | "label">
  fin_purchases: FinTable<FinPurchaseRow, "family_id" | "item">
  memory_pages: FinTable<MemoryPageRow, "family_id" | "slug" | "title" | "kind" | "version">
  fin_sheet_snapshots: FinTable<FinSheetSnapshotRow, "family_id" | "sheet_id" | "tab" | "payload">
  fin_rules: FinTable<FinRuleRow, "family_id" | "match_text" | "group_key">
  fin_transactions: FinTable<FinTransactionRow, "family_id" | "account_id" | "provider_txn_id" | "posted_on" | "amount_cents" | "description" | "status">
  fin_debts: FinTable<FinDebtRow, "family_id" | "name" | "kind" | "owner_label">
  fin_debt_snapshots: FinTable<FinDebtSnapshotRow, "family_id" | "debt_id" | "as_of" | "balance_cents" | "source">
  fin_bills: FinTable<FinBillRow, "family_id" | "name" | "owner_label" | "due_day">
  fin_import_batches: FinTable<FinImportBatchRow, "family_id" | "source" | "row_count">
}

export type FinanceViews = {
  v_memory_pages_current: FinView<MemoryPageRow>
  v_fin_monthly_by_group: FinView<{
    family_id: string; month: string; group_key: string; label: string
    is_household: boolean; spent_cents: number; limit_cents: number
  }>
  v_fin_account_coverage: FinView<{
    family_id: string; account_id: string; name: string; owner_label: string
    institution_name: string; last_txn_on: string; last_synced_at: string; is_stale: boolean
  }>
  v_fin_pass_through_unmatched: FinView<{
    family_id: string; txn_id: string; posted_on: string; amount_cents: number
    description: string; direction: string
  }>
  v_fin_debt_summary: FinView<{
    family_id: string; as_of_month: string; total_balance_cents: number
    prev_total_balance_cents: number; change_cents: number; interest_cents: number
    late_fee_cents: number
  }>
  v_fin_payoff_order: FinView<{
    family_id: string; debt_id: string; name: string; apr_bps: number
    balance_cents: number; min_payment_cents: number; rank: number
  }>
  v_fin_bills_due: FinView<{
    family_id: string; bill_id: string; name: string; owner_label: string
    due_on: string; amount_cents: number; autopay: boolean; paid: boolean
  }>
}

export type FinanceFunctions = {
  fn_fin_store_enrollment: {
    Args: {
      p_family_id: string
      p_owner_label: string
      p_provider_enrollment_id: string
      p_institution_name: string | null
      p_access_token: string
    }
    Returns: string
  }
  fn_fin_enrollment_token: { Args: { p_enrollment_id: string }; Returns: string }
  fn_fin_store_simplefin: { Args: { p_family_id: string; p_access_url: string }; Returns: string }
  fn_fin_apply_rules: { Args: { p_family_id: string }; Returns: number }
  fn_fin_set_group: { Args: { p_txn_id: string; p_group_key: string | null }; Returns: undefined }
  fn_fin_seed_groups: { Args: { p_family_id: string }; Returns: number }
  fn_fin_seed_rules: { Args: { p_family_id: string }; Returns: number }
  // Not in CONTRACT.md's RPC list; defined in the finance migration, granted to anon.
  fn_fin_check_sync_secret: { Args: { p_secret: string }; Returns: boolean }
  // Sheet Apps Script secret (Vault sheet_sync_secret); granted to anon.
  fn_fin_check_sheet_secret: { Args: { p_secret: string }; Returns: boolean }
}
// ─── END finance ──────────────────────────────────────────────────────────────

// ============================================================================
// BEGIN finance module types (hand-written by the UI track, from
// docs/finance/CONTRACT.md). Delete this whole block once the generated types
// include the fin_* tables, views and functions, and point FinanceDatabase at
// Database. Kept as an intersection so it never edits a generated line above.
// ============================================================================

type FinOwnerLabel = string // 'Fernando' | 'Yenny' by convention; text in the schema

type FinTables = {
  fin_enrollments: {
    Row: {
      id: string
      family_id: string
      linked_by_user_id: string | null
      owner_label: FinOwnerLabel
      provider: string
      provider_enrollment_id: string
      institution_name: string | null
      vault_secret_id: string
      status: "active" | "disconnected" | "error"
      last_synced_at: string | null
      last_error: string | null
      created_at: string
    }
    Insert: never
    Update: never
    Relationships: []
  }
  fin_accounts: {
    Row: {
      id: string
      family_id: string
      enrollment_id: string | null
      provider_account_id: string
      name: string
      institution_name: string | null
      type: "depository" | "credit"
      subtype: string | null
      last_four: string | null
      owner_label: FinOwnerLabel
      status: string
      balance_cents: number | null
      balance_as_of: string | null
      created_at: string
    }
    Insert: never
    Update: never
    Relationships: []
  }
  fin_groups: {
    Row: {
      family_id: string
      key: string
      label: string
      is_household: boolean
      is_excluded: boolean
      monthly_limit_cents: number | null
      sort: number
    }
    Insert: {
      family_id: string
      key: string
      label: string
      is_household?: boolean
      is_excluded?: boolean
      monthly_limit_cents?: number | null
      sort?: number
    }
    Update: {
      label?: string
      monthly_limit_cents?: number | null
      sort?: number
    }
    Relationships: []
  }
  fin_transactions: {
    Row: {
      id: string
      family_id: string
      account_id: string
      provider_txn_id: string
      posted_on: string
      amount_cents: number
      description: string
      counterparty: string | null
      provider_category: string | null
      status: "posted" | "pending"
      group_key: string | null
      group_source: "rule" | "manual" | "default" | null
      source: "teller" | "import" | "manual"
      import_batch_id: string | null
      created_at: string
      updated_at: string
    }
    Insert: never
    Update: never
    Relationships: []
  }
  fin_debts: {
    Row: {
      id: string
      family_id: string
      name: string
      kind: "credit_card" | "personal_loan" | "auto_loan" | "student_loan" | "family_loan" | "other"
      owner_label: FinOwnerLabel
      account_id: string | null
      apr_bps: number | null
      min_payment_cents: number | null
      due_day: number | null
      credit_limit_cents: number | null
      is_active: boolean
      created_at: string
    }
    Insert: {
      id?: string
      family_id: string
      name: string
      kind: FinTables["fin_debts"]["Row"]["kind"]
      owner_label: FinOwnerLabel
      account_id?: string | null
      apr_bps?: number | null
      min_payment_cents?: number | null
      due_day?: number | null
      credit_limit_cents?: number | null
      is_active?: boolean
    }
    Update: Partial<FinTables["fin_debts"]["Insert"]>
    Relationships: []
  }
  fin_debt_snapshots: {
    Row: {
      id: string
      family_id: string
      debt_id: string
      as_of: string
      balance_cents: number
      source: "manual" | "teller" | "import"
    }
    Insert: {
      id?: string
      family_id: string
      debt_id: string
      as_of: string
      balance_cents: number
      source: "manual" | "teller" | "import"
    }
    Update: Partial<FinTables["fin_debt_snapshots"]["Insert"]>
    Relationships: []
  }
  fin_bills: {
    Row: {
      id: string
      family_id: string
      name: string
      owner_label: FinOwnerLabel
      amount_cents: number | null
      due_day: number
      autopay: boolean
      pay_from_account_id: string | null
      debt_id: string | null
      match_text: string | null
      is_active: boolean
    }
    Insert: {
      id?: string
      family_id: string
      name: string
      owner_label: FinOwnerLabel
      amount_cents?: number | null
      due_day: number
      autopay?: boolean
      pay_from_account_id?: string | null
      debt_id?: string | null
      match_text?: string | null
      is_active?: boolean
    }
    Update: Partial<FinTables["fin_bills"]["Insert"]>
    Relationships: []
  }
  fin_import_batches: {
    Row: {
      id: string
      family_id: string
      imported_by_user_id: string | null
      source: "rocket_money" | "bofa_statement" | "other"
      file_name: string | null
      row_count: number
      created_at: string
    }
    Insert: never
    Update: never
    Relationships: []
  }
}

// Views: every column nullable, the way the generator types view columns.
type FinViews = {
  v_fin_monthly_by_group: {
    Row: {
      family_id: string | null
      month: string | null
      group_key: string | null
      label: string | null
      is_household: boolean | null
      spent_cents: number | null
      limit_cents: number | null
      sort: number | null
    }
    Relationships: []
  }
  v_fin_account_coverage: {
    Row: {
      family_id: string | null
      account_id: string | null
      name: string | null
      owner_label: string | null
      institution_name: string | null
      last_txn_on: string | null
      last_synced_at: string | null
      is_stale: boolean | null
    }
    Relationships: []
  }
  v_fin_pass_through_unmatched: {
    Row: {
      family_id: string | null
      txn_id: string | null
      posted_on: string | null
      amount_cents: number | null
      description: string | null
      direction: "inbound" | "outbound" | null
    }
    Relationships: []
  }
  v_fin_debt_summary: {
    Row: {
      family_id: string | null
      as_of_month: string | null
      total_balance_cents: number | null
      prev_total_balance_cents: number | null
      change_cents: number | null
      interest_cents: number | null
      late_fee_cents: number | null
    }
    Relationships: []
  }
  v_fin_payoff_order: {
    Row: {
      family_id: string | null
      debt_id: string | null
      name: string | null
      apr_bps: number | null
      balance_cents: number | null
      min_payment_cents: number | null
      rank: number | null
    }
    Relationships: []
  }
  v_fin_bills_due: {
    Row: {
      family_id: string | null
      bill_id: string | null
      name: string | null
      owner_label: string | null
      due_on: string | null
      amount_cents: number | null
      autopay: boolean | null
      paid: boolean | null // null = no match_text, so it can't be told
    }
    Relationships: []
  }
}

type FinFunctions = {
  fn_fin_set_group: {
    // p_group_key null = back to "needs review" (used by Undo).
    Args: { p_txn_id: string; p_group_key: string | null }
    Returns: undefined
  }
  fn_fin_apply_rules: { Args: { p_family_id: string }; Returns: number }
  // Idempotent; seeds fin_groups and fin_rules for a family created after the migration.
  fn_fin_seed_rules: { Args: { p_family_id: string }; Returns: number }
  fn_fin_store_enrollment: {
    Args: {
      p_family_id: string
      p_owner_label: string
      p_provider_enrollment_id: string
      p_institution_name: string | null
      p_access_token: string
    }
    Returns: string
  }
}

type PublicSchema = Database["public"]

export type FinanceDatabase = Omit<Database, "public"> & {
  public: Omit<PublicSchema, "Tables" | "Views" | "Functions"> & {
    Tables: PublicSchema["Tables"] & FinTables
    Views: PublicSchema["Views"] & FinViews
    Functions: PublicSchema["Functions"] & FinFunctions
  }
}

export type FinRow<T extends keyof FinTables> = FinTables[T]["Row"]
export type FinViewRow<V extends keyof FinViews> = FinViews[V]["Row"]

// ============================================================================
// END finance module types
// ============================================================================
