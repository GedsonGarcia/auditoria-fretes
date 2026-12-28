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
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      audit_access_grants: {
        Row: {
          active: boolean
          created_at: string
          email: string
          name: string
          role: Database["public"]["Enums"]["app_role"]
          team: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          email: string
          name?: string
          role: Database["public"]["Enums"]["app_role"]
          team?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          email?: string
          name?: string
          role?: Database["public"]["Enums"]["app_role"]
          team?: string
        }
        Relationships: []
      }
      audit_adjustment_limits: {
        Row: {
          created_at: string
          created_by: string
          id: string
          max_brl: number | null
          max_pct: number | null
          notes: string
          valid_from: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string
          id?: string
          max_brl?: number | null
          max_pct?: number | null
          notes?: string
          valid_from: string
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          max_brl?: number | null
          max_pct?: number | null
          notes?: string
          valid_from?: string
        }
        Relationships: []
      }
      audit_occurrences: {
        Row: {
          amount: number | null
          branch: string
          carrier: string
          created_at: string
          cte_key: string
          cte_number: string
          description: string
          id: string
          issued_on: string | null
          status: string
          status_changed_at: string | null
          status_changed_by: string | null
          type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          branch?: string
          carrier?: string
          created_at?: string
          cte_key: string
          cte_number: string
          description?: string
          id: string
          issued_on?: string | null
          status?: string
          status_changed_at?: string | null
          status_changed_by?: string | null
          type: string
          updated_at?: string
        }
        Update: {
          amount?: number | null
          branch?: string
          carrier?: string
          created_at?: string
          cte_key?: string
          cte_number?: string
          description?: string
          id?: string
          issued_on?: string | null
          status?: string
          status_changed_at?: string | null
          status_changed_by?: string | null
          type?: string
          updated_at?: string
        }
        Relationships: []
      }
      bid_participants: {
        Row: {
          bid_id: string
          carrier_id: string | null
          cnpj: string | null
          id: string
          kind: string
          name: string
          offer: NonNullable<Json>
          sla: number | null
          slot: number
          version_id: string | null
        }
        ComputedFields: never
        Insert: {
          bid_id: string
          carrier_id?: string | null
          cnpj?: string | null
          id?: string
          kind: string
          name: string
          offer: NonNullable<Json>
          sla?: number | null
          slot: number
          version_id?: string | null
        }
        Update: {
          bid_id?: string
          carrier_id?: string | null
          cnpj?: string | null
          id?: string
          kind?: string
          name?: string
          offer?: NonNullable<Json>
          sla?: number | null
          slot?: number
          version_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bid_participants_bid_id_fkey"
            columns: ["bid_id"]
            isOneToOne: false
            referencedRelation: "bids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bid_participants_carrier_id_fkey"
            columns: ["carrier_id"]
            isOneToOne: false
            referencedRelation: "carriers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bid_participants_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "freight_table_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      bid_rounds: {
        Row: {
          bid_id: string
          created_at: string
          created_by: string
          id: string
          round: number
          snapshot: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          bid_id: string
          created_at?: string
          created_by?: string
          id?: string
          round: number
          snapshot: NonNullable<Json>
        }
        Update: {
          bid_id?: string
          created_at?: string
          created_by?: string
          id?: string
          round?: number
          snapshot?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "bid_rounds_bid_id_fkey"
            columns: ["bid_id"]
            isOneToOne: false
            referencedRelation: "bids"
            referencedColumns: ["id"]
          },
        ]
      }
      bids: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          branch_id: string
          created_at: string
          created_by: string
          decision: Json | null
          id: string
          leg: string
          name: string
          period_from: string
          period_to: string
          status: string
          updated_at: string
          weights: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          branch_id: string
          created_at?: string
          created_by?: string
          decision?: Json | null
          id?: string
          leg: string
          name: string
          period_from: string
          period_to: string
          status?: string
          updated_at?: string
          weights: NonNullable<Json>
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          branch_id?: string
          created_at?: string
          created_by?: string
          decision?: Json | null
          id?: string
          leg?: string
          name?: string
          period_from?: string
          period_to?: string
          status?: string
          updated_at?: string
          weights?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "bids_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
        ]
      }
      branches: {
        Row: {
          active: boolean
          address: string
          city: string
          cnpj: string
          code: string
          created_at: string
          id: string
          name: string
          state: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          address?: string
          city: string
          cnpj: string
          code: string
          created_at?: string
          id?: string
          name: string
          state: string
        }
        Update: {
          active?: boolean
          address?: string
          city?: string
          cnpj?: string
          code?: string
          created_at?: string
          id?: string
          name?: string
          state?: string
        }
        Relationships: []
      }
      carriers: {
        Row: {
          active: boolean
          cnpj: string
          created_at: string
          created_by: string
          display_name: string
          id: string
          legal_name: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          cnpj: string
          created_at?: string
          created_by?: string
          display_name?: string
          id?: string
          legal_name: string
        }
        Update: {
          active?: boolean
          cnpj?: string
          created_at?: string
          created_by?: string
          display_name?: string
          id?: string
          legal_name?: string
        }
        Relationships: []
      }
      cte_data_corrections: {
        Row: {
          action: string
          created_at: string
          created_by: string
          created_by_email: string
          cte_key: string
          fields: NonNullable<Json>
          id: string
          original: NonNullable<Json>
          reason: string
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          created_by?: string
          created_by_email: string
          cte_key: string
          fields?: NonNullable<Json>
          id?: string
          original?: NonNullable<Json>
          reason: string
        }
        Update: {
          action?: string
          created_at?: string
          created_by?: string
          created_by_email?: string
          cte_key?: string
          fields?: NonNullable<Json>
          id?: string
          original?: NonNullable<Json>
          reason?: string
        }
        Relationships: []
      }
      cte_manual_adjustments: {
        Row: {
          action: string
          audited_after: number
          audited_before: number
          charged: number
          components: NonNullable<Json>
          created_at: string
          created_by: string
          created_by_email: string
          cte_key: string
          id: string
          reason: string
        }
        ComputedFields: never
        Insert: {
          action: string
          audited_after: number
          audited_before: number
          charged: number
          components?: NonNullable<Json>
          created_at?: string
          created_by?: string
          created_by_email: string
          cte_key: string
          id?: string
          reason: string
        }
        Update: {
          action?: string
          audited_after?: number
          audited_before?: number
          charged?: number
          components?: NonNullable<Json>
          created_at?: string
          created_by?: string
          created_by_email?: string
          cte_key?: string
          id?: string
          reason?: string
        }
        Relationships: []
      }
      freight_square_localities: {
        Row: {
          created_at: string
          id: string
          name: string
          position: number
          square_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          position?: number
          square_id: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          position?: number
          square_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "freight_square_localities_square_id_fkey"
            columns: ["square_id"]
            isOneToOne: false
            referencedRelation: "freight_squares"
            referencedColumns: ["id"]
          },
        ]
      }
      freight_squares: {
        Row: {
          carrier_id: string | null
          code: string | null
          created_at: string
          id: string
          name: string
          notes: string
          state: string
        }
        ComputedFields: never
        Insert: {
          carrier_id?: string | null
          code?: string | null
          created_at?: string
          id?: string
          name: string
          notes?: string
          state: string
        }
        Update: {
          carrier_id?: string | null
          code?: string | null
          created_at?: string
          id?: string
          name?: string
          notes?: string
          state?: string
        }
        Relationships: [
          {
            foreignKeyName: "freight_squares_carrier_id_fkey"
            columns: ["carrier_id"]
            isOneToOne: false
            referencedRelation: "carriers"
            referencedColumns: ["id"]
          },
        ]
      }
      freight_table_versions: {
        Row: {
          branch_id: string
          calculation_rules: NonNullable<Json>
          carrier_id: string
          commercial: NonNullable<Json>
          configuration: NonNullable<Json>
          created_at: string
          created_by: string
          destination: string
          id: string
          notes: string
          previous_version_id: string | null
          regions: NonNullable<Json>
          square_id: string | null
          status: string
          valid_from: string
          valid_until: string | null
          weight_bands: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          branch_id: string
          calculation_rules?: NonNullable<Json>
          carrier_id: string
          commercial?: NonNullable<Json>
          configuration?: NonNullable<Json>
          created_at?: string
          created_by?: string
          destination?: string
          id?: string
          notes?: string
          previous_version_id?: string | null
          regions?: NonNullable<Json>
          square_id?: string | null
          status?: string
          valid_from: string
          valid_until?: string | null
          weight_bands?: NonNullable<Json>
        }
        Update: {
          branch_id?: string
          calculation_rules?: NonNullable<Json>
          carrier_id?: string
          commercial?: NonNullable<Json>
          configuration?: NonNullable<Json>
          created_at?: string
          created_by?: string
          destination?: string
          id?: string
          notes?: string
          previous_version_id?: string | null
          regions?: NonNullable<Json>
          square_id?: string | null
          status?: string
          valid_from?: string
          valid_until?: string | null
          weight_bands?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "freight_table_versions_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "freight_table_versions_carrier_id_fkey"
            columns: ["carrier_id"]
            isOneToOne: false
            referencedRelation: "carriers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "freight_table_versions_previous_version_id_fkey"
            columns: ["previous_version_id"]
            isOneToOne: false
            referencedRelation: "freight_table_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "freight_table_versions_square_id_fkey"
            columns: ["square_id"]
            isOneToOne: false
            referencedRelation: "freight_squares"
            referencedColumns: ["id"]
          },
        ]
      }
      imported_ctes: {
        Row: {
          access_key: string
          cargo_value: number | null
          carrier_cnpj: string | null
          carrier_name: string | null
          cfop: string | null
          components: NonNullable<Json>
          cte_type: string | null
          end_city: string | null
          end_state: string | null
          icms: Json | null
          id: string
          imported_at: string
          imported_by: string | null
          invoice_keys: string[]
          issued_at: string
          number: string
          payer_cnpj: string | null
          payer_name: string | null
          protocol_status: string | null
          quantities: NonNullable<Json>
          receivable: number | null
          recipient_cep: string | null
          recipient_city: string | null
          recipient_cnpj: string | null
          recipient_name: string | null
          recipient_state: string | null
          sender_city: string | null
          sender_cnpj: string | null
          sender_email: string | null
          sender_name: string | null
          sender_state: string | null
          series: string | null
          start_city: string | null
          start_state: string | null
          total_freight: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_key: string
          cargo_value?: number | null
          carrier_cnpj?: string | null
          carrier_name?: string | null
          cfop?: string | null
          components?: NonNullable<Json>
          cte_type?: string | null
          end_city?: string | null
          end_state?: string | null
          icms?: Json | null
          id?: string
          imported_at?: string
          imported_by?: string | null
          invoice_keys?: string[]
          issued_at: string
          number: string
          payer_cnpj?: string | null
          payer_name?: string | null
          protocol_status?: string | null
          quantities?: NonNullable<Json>
          receivable?: number | null
          recipient_cep?: string | null
          recipient_city?: string | null
          recipient_cnpj?: string | null
          recipient_name?: string | null
          recipient_state?: string | null
          sender_city?: string | null
          sender_cnpj?: string | null
          sender_email?: string | null
          sender_name?: string | null
          sender_state?: string | null
          series?: string | null
          start_city?: string | null
          start_state?: string | null
          total_freight?: number | null
          updated_at?: string
        }
        Update: {
          access_key?: string
          cargo_value?: number | null
          carrier_cnpj?: string | null
          carrier_name?: string | null
          cfop?: string | null
          components?: NonNullable<Json>
          cte_type?: string | null
          end_city?: string | null
          end_state?: string | null
          icms?: Json | null
          id?: string
          imported_at?: string
          imported_by?: string | null
          invoice_keys?: string[]
          issued_at?: string
          number?: string
          payer_cnpj?: string | null
          payer_name?: string | null
          protocol_status?: string | null
          quantities?: NonNullable<Json>
          receivable?: number | null
          recipient_cep?: string | null
          recipient_city?: string | null
          recipient_cnpj?: string | null
          recipient_name?: string | null
          recipient_state?: string | null
          sender_city?: string | null
          sender_cnpj?: string | null
          sender_email?: string | null
          sender_name?: string | null
          sender_state?: string | null
          series?: string | null
          start_city?: string | null
          start_state?: string | null
          total_freight?: number | null
          updated_at?: string
        }
        Relationships: []
      }
      invoice_discounts: {
        Row: {
          action: string
          amount: number
          branch_id: string | null
          carrier_id: string
          created_at: string
          created_by: string
          created_by_email: string
          ctes: NonNullable<Json>
          document_ref: string
          id: string
          invoice_id: string | null
          invoice_number: string
          kind: string | null
          notes: string
          obtained_on: string | null
          reverses_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          amount?: number
          branch_id?: string | null
          carrier_id: string
          created_at?: string
          created_by?: string
          created_by_email: string
          ctes?: NonNullable<Json>
          document_ref?: string
          id?: string
          invoice_id?: string | null
          invoice_number: string
          kind?: string | null
          notes: string
          obtained_on?: string | null
          reverses_id?: string | null
        }
        Update: {
          action?: string
          amount?: number
          branch_id?: string | null
          carrier_id?: string
          created_at?: string
          created_by?: string
          created_by_email?: string
          ctes?: NonNullable<Json>
          document_ref?: string
          id?: string
          invoice_id?: string | null
          invoice_number?: string
          kind?: string | null
          notes?: string
          obtained_on?: string | null
          reverses_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoice_discounts_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_discounts_carrier_id_fkey"
            columns: ["carrier_id"]
            isOneToOne: false
            referencedRelation: "carriers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_discounts_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_discounts_reverses_id_fkey"
            columns: ["reverses_id"]
            isOneToOne: false
            referencedRelation: "invoice_discounts"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_imports: {
        Row: {
          content_hash: string
          file_name: string
          id: string
          imported_at: string
          imported_by: string
        }
        ComputedFields: never
        Insert: {
          content_hash: string
          file_name: string
          id?: string
          imported_at?: string
          imported_by?: string
        }
        Update: {
          content_hash?: string
          file_name?: string
          id?: string
          imported_at?: string
          imported_by?: string
        }
        Relationships: []
      }
      invoice_items: {
        Row: {
          branch_id: string
          charged_components: NonNullable<Json>
          charged_total: number | null
          cte_key: string | null
          cte_number: string
          id: string
          invoice_id: string
          source_row: NonNullable<Json>
          weight_kg: number | null
        }
        ComputedFields: never
        Insert: {
          branch_id: string
          charged_components?: NonNullable<Json>
          charged_total?: number | null
          cte_key?: string | null
          cte_number: string
          id?: string
          invoice_id: string
          source_row: NonNullable<Json>
          weight_kg?: number | null
        }
        Update: {
          branch_id?: string
          charged_components?: NonNullable<Json>
          charged_total?: number | null
          cte_key?: string | null
          cte_number?: string
          id?: string
          invoice_id?: string
          source_row?: NonNullable<Json>
          weight_kg?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "invoice_items_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_items_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          carrier_id: string
          created_at: string
          declared_total: number | null
          due_on: string | null
          id: string
          import_id: string
          issued_on: string
          number: string
          status: string
        }
        ComputedFields: never
        Insert: {
          carrier_id: string
          created_at?: string
          declared_total?: number | null
          due_on?: string | null
          id?: string
          import_id: string
          issued_on: string
          number: string
          status?: string
        }
        Update: {
          carrier_id?: string
          created_at?: string
          declared_total?: number | null
          due_on?: string | null
          id?: string
          import_id?: string
          issued_on?: string
          number?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoices_carrier_id_fkey"
            columns: ["carrier_id"]
            isOneToOne: false
            referencedRelation: "carriers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_import_id_fkey"
            columns: ["import_id"]
            isOneToOne: false
            referencedRelation: "invoice_imports"
            referencedColumns: ["id"]
          },
        ]
      }
      ppv_rules: {
        Row: {
          branch_id: string
          created_at: string
          created_by: string
          dest_uf: string
          id: string
          max_pct: number
          notes: string
          valid_from: string
        }
        ComputedFields: never
        Insert: {
          branch_id: string
          created_at?: string
          created_by?: string
          dest_uf: string
          id?: string
          max_pct: number
          notes?: string
          valid_from: string
        }
        Update: {
          branch_id?: string
          created_at?: string
          created_by?: string
          dest_uf?: string
          id?: string
          max_pct?: number
          notes?: string
          valid_from?: string
        }
        Relationships: [
          {
            foreignKeyName: "ppv_rules_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          active: boolean
          created_at: string
          id: string
          name: string
          team: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          id: string
          name?: string
          team?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          name?: string
          team?: string
        }
        Relationships: []
      }
      saving_initiatives: {
        Row: {
          base_cost: number
          base_ctes: number
          branch_id: string | null
          carrier_from_id: string
          carrier_to_id: string
          created_at: string
          created_by: string
          fees: string[] | null
          id: string
          kind: string
          name: string
          negotiated_pct: number | null
          notes: string
          projected_12m: number
          requested_pct: number | null
          scope: string | null
          start_on: string
        }
        ComputedFields: never
        Insert: {
          base_cost?: number
          base_ctes?: number
          branch_id?: string | null
          carrier_from_id: string
          carrier_to_id: string
          created_at?: string
          created_by?: string
          fees?: string[] | null
          id?: string
          kind: string
          name: string
          negotiated_pct?: number | null
          notes?: string
          projected_12m: number
          requested_pct?: number | null
          scope?: string | null
          start_on: string
        }
        Update: {
          base_cost?: number
          base_ctes?: number
          branch_id?: string | null
          carrier_from_id?: string
          carrier_to_id?: string
          created_at?: string
          created_by?: string
          fees?: string[] | null
          id?: string
          kind?: string
          name?: string
          negotiated_pct?: number | null
          notes?: string
          projected_12m?: number
          requested_pct?: number | null
          scope?: string | null
          start_on?: string
        }
        Relationships: [
          {
            foreignKeyName: "saving_initiatives_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "saving_initiatives_carrier_from_id_fkey"
            columns: ["carrier_from_id"]
            isOneToOne: false
            referencedRelation: "carriers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "saving_initiatives_carrier_to_id_fkey"
            columns: ["carrier_to_id"]
            isOneToOne: false
            referencedRelation: "carriers"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      audit_activate_account: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      audit_approve_bid: {
        Args: { _decision: Json; _id: string }
        Returns: undefined
      }
      audit_can_read: { Args: Record<PropertyKey, never>; Returns: boolean }
      audit_can_write: { Args: Record<PropertyKey, never>; Returns: boolean }
      audit_delete_invoice: { Args: { _id: string }; Returns: undefined }
      audit_delete_square: { Args: { _id: string }; Returns: undefined }
      audit_delete_version: { Args: { _id: string }; Returns: undefined }
      audit_import_ctes: { Args: { payload: Json }; Returns: Json }
      audit_import_invoices: { Args: { payload: Json }; Returns: number }
      audit_save_adjustment_limit: { Args: { item: Json }; Returns: string }
      audit_save_cte_adjustment: { Args: { item: Json }; Returns: string }
      audit_save_cte_correction: { Args: { item: Json }; Returns: string }
      audit_save_invoice_discount: { Args: { item: Json }; Returns: string }
      audit_save_ppv_rule: { Args: { item: Json }; Returns: string }
      audit_save_saving_initiative: { Args: { item: Json }; Returns: string }
      audit_save_square: {
        Args: {
          _carrier_id: string
          _localities: string[]
          _name: string
          _state: string
        }
        Returns: string
      }
      audit_set_occurrence_status: {
        Args: { p_id: string; p_status: string }
        Returns: undefined
      }
      audit_update_square: {
        Args: {
          _carrier_id: string
          _id: string
          _localities?: string[]
          _name: string
          _state: string
        }
        Returns: string
      }
      audit_upsert_occurrences: { Args: { rows: Json }; Returns: number }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
    }
    Enums: {
      app_role: "admin" | "transportes" | "consulta"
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
      app_role: ["admin", "transportes", "consulta"],
    },
  },
} as const
