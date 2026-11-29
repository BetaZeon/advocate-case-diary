
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "app_settings": {
                  Row: {
                    "jawabdawa_sent_days": number,"owner_id": string,"registration_days": number,"updated_at": string,"vakalatnama_days": number
                  }
                  ComputedFields: never
                  Insert: {
                    "jawabdawa_sent_days"?: number,"owner_id"?: string,"registration_days"?: number,"updated_at"?: string,"vakalatnama_days"?: number
                  }
                  Update: {
                    "jawabdawa_sent_days"?: number,"owner_id"?: string,"registration_days"?: number,"updated_at"?: string,"vakalatnama_days"?: number
                  }
                  Relationships: [
                    
                  ]
                },"case_activity": {
                  Row: {
                    "case_id": string,"description": string,"event_type": Database["public"]['Enums']["activity_event"],"id": number,"metadata": NonNullable<Json>,"occurred_at": string,"owner_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "case_id": string,"description": string,"event_type": Database["public"]['Enums']["activity_event"],"id"?: never,"metadata"?: NonNullable<Json>,"occurred_at"?: string,"owner_id"?: string
                  }
                  Update: {
                    "case_id"?: string,"description"?: string,"event_type"?: Database["public"]['Enums']["activity_event"],"id"?: never,"metadata"?: NonNullable<Json>,"occurred_at"?: string,"owner_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "case_activity_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_activity_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_archived"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_activity_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_case_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_activity_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_jawabdawa_pending"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_activity_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_jawabdawa_to_send"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_activity_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_my_allocated"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_activity_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_registration_pending"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_activity_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_vakalatnama_pending"
      referencedColumns: ["id"]
    }
                  ]
                },"case_documents": {
                  Row: {
                    "case_id": string,"category_id": string,"deleted_at": string | null,"file_name": string,"id": string,"mime_type": string,"owner_id": string,"size_bytes": number,"storage_path": string,"updated_at": string,"uploaded_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "case_id": string,"category_id": string,"deleted_at"?: string | null,"file_name": string,"id"?: string,"mime_type": string,"owner_id"?: string,"size_bytes": number,"storage_path": string,"updated_at"?: string,"uploaded_at"?: string
                  }
                  Update: {
                    "case_id"?: string,"category_id"?: string,"deleted_at"?: string | null,"file_name"?: string,"id"?: string,"mime_type"?: string,"owner_id"?: string,"size_bytes"?: number,"storage_path"?: string,"updated_at"?: string,"uploaded_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "case_documents_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_documents_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_archived"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_documents_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_case_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_documents_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_jawabdawa_pending"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_documents_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_jawabdawa_to_send"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_documents_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_my_allocated"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_documents_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_registration_pending"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_documents_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_vakalatnama_pending"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_documents_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "document_categories"
      referencedColumns: ["id"]
    }
                  ]
                },"cases": {
                  Row: {
                    "accident_date": string | null,"appointment_date": string,"appointment_ref_no": string | null,"archive_reason": Database["public"]['Enums']["archive_reason"] | null,"archived_at": string | null,"case_code": string,"case_number": string | null,"case_title": string,"case_type": string | null,"claim_amount": number | null,"claim_number": string | null,"claimant_name": string,"close_reason": Database["public"]['Enums']["close_reason"] | null,"closed_at": string | null,"company_id": string,"court_name": string | null,"created_at": string,"description": string | null,"district": string | null,"id": string,"insurance_company": string | null,"lifecycle": Database["public"]['Enums']["case_lifecycle"],"opposite_party_name": string | null,"owner_id": string,"policy_number": string | null,"previous_lifecycle": Database["public"]['Enums']["case_lifecycle"] | null,"remarks": string | null,"state": string | null,"status_note": string | null,"updated_at": string,"vehicle_reg_no": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "accident_date"?: string | null,"appointment_date": string,"appointment_ref_no"?: string | null,"archive_reason"?: Database["public"]['Enums']["archive_reason"] | null,"archived_at"?: string | null,"case_code": string,"case_number"?: string | null,"case_title": string,"case_type"?: string | null,"claim_amount"?: number | null,"claim_number"?: string | null,"claimant_name": string,"close_reason"?: Database["public"]['Enums']["close_reason"] | null,"closed_at"?: string | null,"company_id": string,"court_name"?: string | null,"created_at"?: string,"description"?: string | null,"district"?: string | null,"id"?: string,"insurance_company"?: string | null,"lifecycle"?: Database["public"]['Enums']["case_lifecycle"],"opposite_party_name"?: string | null,"owner_id"?: string,"policy_number"?: string | null,"previous_lifecycle"?: Database["public"]['Enums']["case_lifecycle"] | null,"remarks"?: string | null,"state"?: string | null,"status_note"?: string | null,"updated_at"?: string,"vehicle_reg_no"?: string | null
                  }
                  Update: {
                    "accident_date"?: string | null,"appointment_date"?: string,"appointment_ref_no"?: string | null,"archive_reason"?: Database["public"]['Enums']["archive_reason"] | null,"archived_at"?: string | null,"case_code"?: string,"case_number"?: string | null,"case_title"?: string,"case_type"?: string | null,"claim_amount"?: number | null,"claim_number"?: string | null,"claimant_name"?: string,"close_reason"?: Database["public"]['Enums']["close_reason"] | null,"closed_at"?: string | null,"company_id"?: string,"court_name"?: string | null,"created_at"?: string,"description"?: string | null,"district"?: string | null,"id"?: string,"insurance_company"?: string | null,"lifecycle"?: Database["public"]['Enums']["case_lifecycle"],"opposite_party_name"?: string | null,"owner_id"?: string,"policy_number"?: string | null,"previous_lifecycle"?: Database["public"]['Enums']["case_lifecycle"] | null,"remarks"?: string | null,"state"?: string | null,"status_note"?: string | null,"updated_at"?: string,"vehicle_reg_no"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "cases_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    }
                  ]
                },"companies": {
                  Row: {
                    "address": string | null,"contact_number": string | null,"contact_person": string | null,"created_at": string,"email": string | null,"id": string,"name": string,"office_address": string | null,"owner_id": string,"remarks": string | null,"status": Database["public"]['Enums']["company_status"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address"?: string | null,"contact_number"?: string | null,"contact_person"?: string | null,"created_at"?: string,"email"?: string | null,"id"?: string,"name": string,"office_address"?: string | null,"owner_id"?: string,"remarks"?: string | null,"status"?: Database["public"]['Enums']["company_status"],"updated_at"?: string
                  }
                  Update: {
                    "address"?: string | null,"contact_number"?: string | null,"contact_person"?: string | null,"created_at"?: string,"email"?: string | null,"id"?: string,"name"?: string,"office_address"?: string | null,"owner_id"?: string,"remarks"?: string | null,"status"?: Database["public"]['Enums']["company_status"],"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"document_categories": {
                  Row: {
                    "code": string | null,"created_at": string,"id": string,"name": string,"owner_id": string | null,"sort_order": number
                  }
                  ComputedFields: never
                  Insert: {
                    "code"?: string | null,"created_at"?: string,"id"?: string,"name": string,"owner_id"?: string | null,"sort_order"?: number
                  }
                  Update: {
                    "code"?: string | null,"created_at"?: string,"id"?: string,"name"?: string,"owner_id"?: string | null,"sort_order"?: number
                  }
                  Relationships: [
                    
                  ]
                },"jawabdawa_tracking": {
                  Row: {
                    "case_id": string,"owner_id": string,"prepared_at": string | null,"received_at": string | null,"received_courier_name": string | null,"received_courier_ref": string | null,"remarks": string | null,"sent_at": string | null,"sent_courier_name": string | null,"sent_courier_ref": string | null,"stage": Database["public"]['Enums']["jawabdawa_stage"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "case_id": string,"owner_id"?: string,"prepared_at"?: string | null,"received_at"?: string | null,"received_courier_name"?: string | null,"received_courier_ref"?: string | null,"remarks"?: string | null,"sent_at"?: string | null,"sent_courier_name"?: string | null,"sent_courier_ref"?: string | null,"stage"?: Database["public"]['Enums']["jawabdawa_stage"],"updated_at"?: string
                  }
                  Update: {
                    "case_id"?: string,"owner_id"?: string,"prepared_at"?: string | null,"received_at"?: string | null,"received_courier_name"?: string | null,"received_courier_ref"?: string | null,"remarks"?: string | null,"sent_at"?: string | null,"sent_courier_name"?: string | null,"sent_courier_ref"?: string | null,"stage"?: Database["public"]['Enums']["jawabdawa_stage"],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "jawabdawa_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "cases"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "jawabdawa_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_archived"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "jawabdawa_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_case_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "jawabdawa_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_jawabdawa_pending"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "jawabdawa_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_jawabdawa_to_send"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "jawabdawa_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_my_allocated"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "jawabdawa_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_registration_pending"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "jawabdawa_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_vakalatnama_pending"
      referencedColumns: ["id"]
    }
                  ]
                },"notifications": {
                  Row: {
                    "body": string | null,"case_id": string | null,"created_at": string,"dedupe_key": string | null,"id": string,"owner_id": string,"read_at": string | null,"title": string,"type": Database["public"]['Enums']["notification_type"]
                  }
                  ComputedFields: never
                  Insert: {
                    "body"?: string | null,"case_id"?: string | null,"created_at"?: string,"dedupe_key"?: string | null,"id"?: string,"owner_id"?: string,"read_at"?: string | null,"title": string,"type": Database["public"]['Enums']["notification_type"]
                  }
                  Update: {
                    "body"?: string | null,"case_id"?: string | null,"created_at"?: string,"dedupe_key"?: string | null,"id"?: string,"owner_id"?: string,"read_at"?: string | null,"title"?: string,"type"?: Database["public"]['Enums']["notification_type"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "notifications_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_archived"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_case_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_jawabdawa_pending"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_jawabdawa_to_send"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_my_allocated"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_registration_pending"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "v_vakalatnama_pending"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "created_at": string,"email": string | null,"full_name": string | null,"id": string,"phone": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"email"?: string | null,"full_name"?: string | null,"id": string,"phone"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"email"?: string | null,"full_name"?: string | null,"id"?: string,"phone"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"registration_tracking": {
                  Row: {
                    "case_id": string,"decided_at": string | null,"decision_note": string | null,"owner_id": string,"received_at": string | null,"remarks": string | null,"sent_at": string | null,"status": Database["public"]['Enums']["registration_status"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "case_id": string,"decided_at"?: string | null,"decision_note"?: string | null,"owner_id"?: string,"received_at"?: string | null,"remarks"?: string | null,"sent_at"?: string | null,"status"?: Database["public"]['Enums']["registration_status"],"updated_at"?: string
                  }
                  Update: {
                    "case_id"?: string,"decided_at"?: string | null,"decision_note"?: string | null,"owner_id"?: string,"received_at"?: string | null,"remarks"?: string | null,"sent_at"?: string | null,"status"?: Database["public"]['Enums']["registration_status"],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "registration_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "cases"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "registration_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_archived"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "registration_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_case_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "registration_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_jawabdawa_pending"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "registration_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_jawabdawa_to_send"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "registration_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_my_allocated"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "registration_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_registration_pending"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "registration_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_vakalatnama_pending"
      referencedColumns: ["id"]
    }
                  ]
                },"vakalatnama_tracking": {
                  Row: {
                    "case_id": string,"courier_name": string | null,"courier_ref": string | null,"owner_id": string,"received_at": string | null,"remarks": string | null,"status": Database["public"]['Enums']["vakalatnama_status"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "case_id": string,"courier_name"?: string | null,"courier_ref"?: string | null,"owner_id"?: string,"received_at"?: string | null,"remarks"?: string | null,"status"?: Database["public"]['Enums']["vakalatnama_status"],"updated_at"?: string
                  }
                  Update: {
                    "case_id"?: string,"courier_name"?: string | null,"courier_ref"?: string | null,"owner_id"?: string,"received_at"?: string | null,"remarks"?: string | null,"status"?: Database["public"]['Enums']["vakalatnama_status"],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "vakalatnama_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "cases"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vakalatnama_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_archived"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vakalatnama_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_case_list"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vakalatnama_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_jawabdawa_pending"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vakalatnama_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_jawabdawa_to_send"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vakalatnama_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_my_allocated"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vakalatnama_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_registration_pending"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vakalatnama_tracking_case_id_fkey"
      columns: ["case_id"]
isOneToOne: true
      referencedRelation: "v_vakalatnama_pending"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "v_archived": {
                  Row: {
                    "appointment_date": string,"appointment_ref_no": string | null,"archive_reason": Database["public"]['Enums']["archive_reason"] | null,"case_code": string,"case_number": string | null,"case_title": string,"claim_number": string | null,"claimant_name": string,"close_reason": Database["public"]['Enums']["close_reason"] | null,"company_id": string,"company_name": string,"created_at": string,"days_pending": number | null,"id": string,"is_overdue": boolean | null,"jawabdawa_sent_at": string | null,"jawabdawa_stage": Database["public"]['Enums']["jawabdawa_stage"],"last_updated_at": string | null,"lifecycle": Database["public"]['Enums']["case_lifecycle"],"opposite_party_name": string | null,"previous_lifecycle": Database["public"]['Enums']["case_lifecycle"] | null,"registration_sent_at": string | null,"registration_status": Database["public"]['Enums']["registration_status"],"vakalatnama_status": Database["public"]['Enums']["vakalatnama_status"],"vehicle_reg_no": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "cases_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    }
                  ]
                },"v_case_list": {
                  Row: {
                    "appointment_date": string,"appointment_ref_no": string | null,"archive_reason": Database["public"]['Enums']["archive_reason"] | null,"case_code": string,"case_number": string | null,"case_title": string,"claim_number": string | null,"claimant_name": string,"close_reason": Database["public"]['Enums']["close_reason"] | null,"company_id": string,"company_name": string,"created_at": string,"days_pending": number | null,"id": string,"is_overdue": boolean | null,"jawabdawa_sent_at": string | null,"jawabdawa_stage": Database["public"]['Enums']["jawabdawa_stage"],"last_updated_at": string | null,"lifecycle": Database["public"]['Enums']["case_lifecycle"],"opposite_party_name": string | null,"previous_lifecycle": Database["public"]['Enums']["case_lifecycle"] | null,"registration_sent_at": string | null,"registration_status": Database["public"]['Enums']["registration_status"],"vakalatnama_status": Database["public"]['Enums']["vakalatnama_status"],"vehicle_reg_no": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "cases_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    }
                  ]
                },"v_jawabdawa_pending": {
                  Row: {
                    "appointment_date": string,"appointment_ref_no": string | null,"archive_reason": Database["public"]['Enums']["archive_reason"] | null,"case_code": string,"case_number": string | null,"case_title": string,"claim_number": string | null,"claimant_name": string,"close_reason": Database["public"]['Enums']["close_reason"] | null,"company_id": string,"company_name": string,"created_at": string,"days_pending": number | null,"id": string,"is_overdue": boolean | null,"jawabdawa_sent_at": string | null,"jawabdawa_stage": Database["public"]['Enums']["jawabdawa_stage"],"last_updated_at": string | null,"lifecycle": Database["public"]['Enums']["case_lifecycle"],"opposite_party_name": string | null,"previous_lifecycle": Database["public"]['Enums']["case_lifecycle"] | null,"registration_sent_at": string | null,"registration_status": Database["public"]['Enums']["registration_status"],"vakalatnama_status": Database["public"]['Enums']["vakalatnama_status"],"vehicle_reg_no": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "cases_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    }
                  ]
                },"v_jawabdawa_to_send": {
                  Row: {
                    "appointment_date": string,"appointment_ref_no": string | null,"archive_reason": Database["public"]['Enums']["archive_reason"] | null,"case_code": string,"case_number": string | null,"case_title": string,"claim_number": string | null,"claimant_name": string,"close_reason": Database["public"]['Enums']["close_reason"] | null,"company_id": string,"company_name": string,"created_at": string,"days_pending": number | null,"id": string,"is_overdue": boolean | null,"jawabdawa_sent_at": string | null,"jawabdawa_stage": Database["public"]['Enums']["jawabdawa_stage"],"last_updated_at": string | null,"lifecycle": Database["public"]['Enums']["case_lifecycle"],"opposite_party_name": string | null,"previous_lifecycle": Database["public"]['Enums']["case_lifecycle"] | null,"registration_sent_at": string | null,"registration_status": Database["public"]['Enums']["registration_status"],"vakalatnama_status": Database["public"]['Enums']["vakalatnama_status"],"vehicle_reg_no": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "cases_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    }
                  ]
                },"v_my_allocated": {
                  Row: {
                    "appointment_date": string,"appointment_ref_no": string | null,"archive_reason": Database["public"]['Enums']["archive_reason"] | null,"case_code": string,"case_number": string | null,"case_title": string,"claim_number": string | null,"claimant_name": string,"close_reason": Database["public"]['Enums']["close_reason"] | null,"company_id": string,"company_name": string,"created_at": string,"days_pending": number | null,"id": string,"is_overdue": boolean | null,"jawabdawa_sent_at": string | null,"jawabdawa_stage": Database["public"]['Enums']["jawabdawa_stage"],"last_updated_at": string | null,"lifecycle": Database["public"]['Enums']["case_lifecycle"],"opposite_party_name": string | null,"previous_lifecycle": Database["public"]['Enums']["case_lifecycle"] | null,"registration_sent_at": string | null,"registration_status": Database["public"]['Enums']["registration_status"],"vakalatnama_status": Database["public"]['Enums']["vakalatnama_status"],"vehicle_reg_no": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "cases_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    }
                  ]
                },"v_registration_pending": {
                  Row: {
                    "appointment_date": string,"appointment_ref_no": string | null,"archive_reason": Database["public"]['Enums']["archive_reason"] | null,"case_code": string,"case_number": string | null,"case_title": string,"claim_number": string | null,"claimant_name": string,"close_reason": Database["public"]['Enums']["close_reason"] | null,"company_id": string,"company_name": string,"created_at": string,"days_pending": number | null,"id": string,"is_overdue": boolean | null,"jawabdawa_sent_at": string | null,"jawabdawa_stage": Database["public"]['Enums']["jawabdawa_stage"],"last_updated_at": string | null,"lifecycle": Database["public"]['Enums']["case_lifecycle"],"opposite_party_name": string | null,"previous_lifecycle": Database["public"]['Enums']["case_lifecycle"] | null,"registration_sent_at": string | null,"registration_status": Database["public"]['Enums']["registration_status"],"vakalatnama_status": Database["public"]['Enums']["vakalatnama_status"],"vehicle_reg_no": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "cases_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    }
                  ]
                },"v_vakalatnama_pending": {
                  Row: {
                    "appointment_date": string,"appointment_ref_no": string | null,"archive_reason": Database["public"]['Enums']["archive_reason"] | null,"case_code": string,"case_number": string | null,"case_title": string,"claim_number": string | null,"claimant_name": string,"close_reason": Database["public"]['Enums']["close_reason"] | null,"company_id": string,"company_name": string,"created_at": string,"days_pending": number | null,"id": string,"is_overdue": boolean | null,"jawabdawa_sent_at": string | null,"jawabdawa_stage": Database["public"]['Enums']["jawabdawa_stage"],"last_updated_at": string | null,"lifecycle": Database["public"]['Enums']["case_lifecycle"],"opposite_party_name": string | null,"previous_lifecycle": Database["public"]['Enums']["case_lifecycle"] | null,"registration_sent_at": string | null,"registration_status": Database["public"]['Enums']["registration_status"],"vakalatnama_status": Database["public"]['Enums']["vakalatnama_status"],"vehicle_reg_no": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "cases_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Functions: {
            "archive_case":
{ Args: { "p_case_id": string,"p_note"?: string,"p_reason": Database["public"]['Enums']["archive_reason"] }; Returns: undefined
                           },
"assign_to_other_advocate":
{ Args: { "p_case_id": string,"p_reason"?: string }; Returns: undefined
                           },
"clear_login_attempts":
{ Args: { "p_key": string }; Returns: number
                           },
"close_case":
{ Args: { "p_case_id": string,"p_note"?: string,"p_reason": Database["public"]['Enums']["close_reason"] }; Returns: undefined
                           },
"create_case":
{ Args: { "p_allow_duplicate"?: boolean,"p_case": Json,"p_needs_registration"?: boolean }; Returns: Json
                           },
"generate_overdue_notifications":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"get_dashboard":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_report":
{ Args: { "p_company_id"?: string,"p_from"?: string,"p_report": string,"p_to"?: string }; Returns: Json
                           },
"is_login_locked":
{ Args: { "p_key": string }; Returns: boolean
                           },
"list_orphan_storage_objects":
{ Args: { "p_older_than"?: string }; Returns: string[]
                           },
"login_backoff_ms":
{ Args: { "p_phone_key": string }; Returns: number
                           },
"mark_all_notifications_read":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"mark_jawabdawa_prepared":
{ Args: { "p_at"?: string,"p_case_id": string,"p_remarks"?: string }; Returns: undefined
                           },
"mark_jawabdawa_received":
{ Args: { "p_at"?: string,"p_case_id": string,"p_courier_name"?: string,"p_courier_ref"?: string,"p_remarks"?: string }; Returns: undefined
                           },
"mark_jawabdawa_sent":
{ Args: { "p_at"?: string,"p_case_id": string,"p_courier_name"?: string,"p_courier_ref"?: string,"p_remarks"?: string }; Returns: undefined
                           },
"mark_notification_read":
{ Args: { "p_id": string }; Returns: undefined
                           },
"mark_registration_received":
{ Args: { "p_at"?: string,"p_case_id": string,"p_remarks"?: string }; Returns: undefined
                           },
"mark_vakalatnama_received":
{ Args: { "p_at"?: string,"p_case_id": string,"p_courier_name"?: string,"p_courier_ref"?: string,"p_remarks"?: string }; Returns: undefined
                           },
"purge_expired_documents":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"record_login_attempt":
{ Args: { "p_key": string,"p_success": boolean }; Returns: undefined
                           },
"register_document":
{ Args: { "p_case_id": string,"p_category_id": string,"p_file_name": string,"p_mime_type": string,"p_size_bytes": number,"p_storage_path": string }; Returns: string
                           },
"restore_case":
{ Args: { "p_case_id": string,"p_note"?: string }; Returns: undefined
                           },
"restore_document":
{ Args: { "p_document_id": string }; Returns: undefined
                           },
"search_cases":
{ Args: { "p_filters"?: Json,"p_limit"?: number,"p_offset"?: number,"p_query"?: string }; Returns: {
              "appointment_date": string,"appointment_ref_no": string,"archive_reason": Database["public"]['Enums']["archive_reason"],"case_code": string,"case_number": string,"case_title": string,"claim_number": string,"claimant_name": string,"close_reason": Database["public"]['Enums']["close_reason"],"company_id": string,"company_name": string,"created_at": string,"days_pending": number,"id": string,"is_overdue": boolean,"jawabdawa_sent_at": string,"jawabdawa_stage": Database["public"]['Enums']["jawabdawa_stage"],"last_updated_at": string,"lifecycle": Database["public"]['Enums']["case_lifecycle"],"opposite_party_name": string,"previous_lifecycle": Database["public"]['Enums']["case_lifecycle"],"registration_sent_at": string,"registration_status": Database["public"]['Enums']["registration_status"],"total_count": number,"vakalatnama_status": Database["public"]['Enums']["vakalatnama_status"],"vehicle_reg_no": string
            }[]
                           },
"send_for_registration":
{ Args: { "p_at"?: string,"p_case_id": string,"p_remarks"?: string }; Returns: undefined
                           },
"set_profile_phone":
{ Args: { "p_phone": string }; Returns: string
                           },
"soft_delete_document":
{ Args: { "p_document_id": string }; Returns: undefined
                           },
"transfer_to_allocated":
{ Args: { "p_case_id": string,"p_remarks"?: string }; Returns: undefined
                           },
"update_case":
{ Args: { "p_allow_duplicate"?: boolean,"p_case_id": string,"p_patch": Json }; Returns: undefined
                           },
"update_document":
{ Args: { "p_category_id"?: string,"p_document_id": string,"p_file_name"?: string }; Returns: undefined
                           }
          }
          Enums: {
            "activity_event": "case_created"|"case_updated"|"vakalatnama_received"|"jawabdawa_prepared"|"jawabdawa_sent"|"jawabdawa_received"|"registration_sent"|"registration_received"|"transferred_to_allocated"|"assigned_to_other_advocate"|"case_archived"|"case_closed"|"case_restored"|"document_uploaded"|"document_updated"|"document_deleted"|"document_restored","archive_reason": "assigned_to_other_advocate"|"no_longer_required"|"other","case_lifecycle": "allocated"|"registration_pending"|"closed"|"archived","close_reason": "disposed"|"settled"|"withdrawn"|"other","company_status": "active"|"inactive","jawabdawa_stage": "pending_preparation"|"prepared"|"sent_to_company"|"signed_received","notification_type": "case_added"|"vakalatnama_received"|"jawabdawa_received"|"jawabdawa_sent"|"registration_sent"|"registration_received"|"transferred_to_allocated"|"case_archived"|"overdue_vakalatnama"|"overdue_jawabdawa"|"overdue_registration","registration_status": "not_sent"|"sent"|"received_awaiting_decision"|"transferred"|"assigned_to_other","vakalatnama_status": "pending_receipt"|"received"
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
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            "activity_event": ["case_created", "case_updated", "vakalatnama_received", "jawabdawa_prepared", "jawabdawa_sent", "jawabdawa_received", "registration_sent", "registration_received", "transferred_to_allocated", "assigned_to_other_advocate", "case_archived", "case_closed", "case_restored", "document_uploaded", "document_updated", "document_deleted", "document_restored"],"archive_reason": ["assigned_to_other_advocate", "no_longer_required", "other"],"case_lifecycle": ["allocated", "registration_pending", "closed", "archived"],"close_reason": ["disposed", "settled", "withdrawn", "other"],"company_status": ["active", "inactive"],"jawabdawa_stage": ["pending_preparation", "prepared", "sent_to_company", "signed_received"],"notification_type": ["case_added", "vakalatnama_received", "jawabdawa_received", "jawabdawa_sent", "registration_sent", "registration_received", "transferred_to_allocated", "case_archived", "overdue_vakalatnama", "overdue_jawabdawa", "overdue_registration"],"registration_status": ["not_sent", "sent", "received_awaiting_decision", "transferred", "assigned_to_other"],"vakalatnama_status": ["pending_receipt", "received"]
          }
        }
} as const
