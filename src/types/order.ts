import type { PrintJob } from './print-job'
export type OrderStatus = 'pending_verification' | 'approved' | 'queued' | 'delivered' | 'cancelled';

export interface Order {
  id: string;
  version: number;
  revision: number;
  payment_status: 'pending' | 'verified' | 'rejected';
  amount_due: number;
  legacy_review_required: boolean;
  print_jobs?: PrintJob[];
  customer_name: string;
  contact: string;
  file_name: string;
  file_url: string | null;
  file_path?: string | null;
  file_expires_at?: string | null;
  file_deleted?: boolean;
  // Payment proof lifecycle
  payment_proof_url?: string | null;
  payment_proof_path?: string | null;
  payment_proof_expires_at?: string | null;
  payment_proof_deleted?: boolean;
  color_mode: "bw" | "color";
  copies: number;
  pages: number;
  actual_pages?: number | null;
  paper_size: "A4" | "F4";
  layout?: "1-up" | "2-up" | "4-up";
  scale_mode?: "fit" | "fill" | "100";
  orientation?: "portrait" | "landscape";
  status: OrderStatus;
  created_at: string;
  estimated_time: number; // in minutes
  notes?: string;
  user_note?: string;
}

// For creating a new order (without auto-generated fields)
export interface CreateOrderInput {
  customer_name: string;
  contact: string;
  file_name: string;
  file_url?: string | null;
  file_path?: string | null;
  payment_proof_url?: string | null;
  payment_proof_path?: string | null;
  color_mode: "bw" | "color";
  copies: number;
  pages?: number;
  actual_pages?: number | null;
  paper_size: "A4" | "F4";
  layout?: "1-up" | "2-up" | "4-up";
  scale_mode?: "fit" | "fill" | "100";
  orientation?: "portrait" | "landscape";
  notes?: string;
  user_note?: string;
}

// Database type for Supabase
export type Database = {
  public: {
    Tables: {
      orders: {
        Row: Order;
        Insert: Omit<Order, "id" | "created_at" | "estimated_time" | "status"> & {
          status?: OrderStatus;
          file_path?: string | null;
          actual_pages?: number | null;
          layout?: "1-up" | "2-up" | "4-up";
          scale_mode?: "fit" | "fill" | "100";
          orientation?: "portrait" | "landscape";
          user_note?: string;
        };
        Update: Partial<Omit<Order, "id" | "created_at">> & {
          file_expires_at?: string | null;
          file_deleted?: boolean;
          file_path?: string | null;
          actual_pages?: number | null;
          layout?: "1-up" | "2-up" | "4-up";
          scale_mode?: "fit" | "fill" | "100";
          orientation?: "portrait" | "landscape";
          user_note?: string;
        };
      };
    };
  };
};