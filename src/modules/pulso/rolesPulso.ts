// Quién ve Pulso en la fase 1 (SPEC-feed-pulso §8): los mismos roles que ven «Resumen» de Ventas v2 (`TABS` de
// ventasTabs.ts). El personal entra en la fase 3. Archivo sin dependencias a propósito: lo importan App.tsx y el menú
// sin arrastrar el módulo entero al paquete principal.
import type { UserRole } from '../../shared/types/database'

export const ROLES_PULSO: readonly UserRole[] = ['owner', 'manager', 'contador']

export const puedeVerPulso = (rol: string | null | undefined): boolean =>
  !!rol && (ROLES_PULSO as readonly string[]).includes(rol)
