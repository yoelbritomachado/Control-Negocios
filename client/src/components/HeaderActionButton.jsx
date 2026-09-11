/**
 * HeaderActionButton — PATRÓN REUTILIZABLE para botones del Header (REGLA DE DISEÑO del dueño):
 * TODO botón del header debe acomodarse a CUALQUIER ancho de pantalla sin cortarse ni solaparse.
 *
 * Comportamiento responsivo integrado:
 *  - < 640px (sm): muestra SOLO el icono, con `title` + `aria-label` (tooltip) — nunca se corta.
 *  - >= 640px: icono + label con padding completo.
 *  - `flex-shrink-0` + `whitespace-nowrap`: el pill nunca se deforma; se hace chico ocultando el label.
 *  - El contenedor del header usa `flex-wrap`, así si igual no entra, salta de línea en vez de recortarse.
 *
 * USO para TODO botón nuevo del header:
 *   <HeaderActionButton
 *     icon={MiIcono}
 *     label="Texto del botón"        // se oculta solo en móvil
 *     onClick={handler}
 *     className="bg-blue-600 hover:bg-blue-500 text-white ..."  // colores/skin del botón
 *   />
 */
import React from 'react';
import { cn } from '../lib/utils';

export function HeaderActionButton({
  icon: Icon,
  label,
  onClick,
  title,
  className,
  iconClassName,
  type = 'button',
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      title={title || label}
      aria-label={label}
      className={cn(
        'inline-flex items-center justify-center flex-shrink-0',
        'gap-1 sm:gap-2 px-2 sm:px-3.5 py-1.5 rounded-full',
        'text-xs sm:text-sm font-semibold whitespace-nowrap',
        'active:scale-95 transition-all select-none',
        className
      )}
    >
      {Icon && <Icon className={cn('w-4 h-4 flex-shrink-0', iconClassName)} />}
      {label && <span className="hidden sm:inline">{label}</span>}
    </button>
  );
}

export default HeaderActionButton;
