import { useState, useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import FundPrompt from './FundPrompt';
import { motion, AnimatePresence } from 'framer-motion';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { cn } from '../lib/utils';
import { Sparkles } from 'lucide-react';

// Hook para detectar si es móvil
function useIsMobile() {
    const [isMobile, setIsMobile] = useState(window.innerWidth < 1024);
    
    useEffect(() => {
        const handleResize = () => setIsMobile(window.innerWidth < 1024);
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);
    
    return isMobile;
}

// Background Animation Component
function AnimatedBackground() {
    return (
        <div className="fixed inset-0 overflow-hidden pointer-events-none -z-10">
            {/* Gradient Orbs */}
            <motion.div
                animate={{
                    x: [0, 100, 0],
                    y: [0, -50, 0],
                }}
                transition={{
                    duration: 20,
                    repeat: Infinity,
                    ease: 'linear',
                }}
                className="absolute -top-40 -left-40 w-96 h-96 rounded-full bg-cyan-500/10 blur-3xl"
            />
            <motion.div
                animate={{
                    x: [0, -100, 0],
                    y: [0, 50, 0],
                }}
                transition={{
                    duration: 25,
                    repeat: Infinity,
                    ease: 'linear',
                }}
                className="absolute top-1/2 -right-40 w-96 h-96 rounded-full bg-violet-500/10 blur-3xl"
            />
            <motion.div
                animate={{
                    x: [0, 50, 0],
                    y: [0, 100, 0],
                }}
                transition={{
                    duration: 30,
                    repeat: Infinity,
                    ease: 'linear',
                }}
                className="absolute -bottom-40 left-1/3 w-96 h-96 rounded-full bg-emerald-500/10 blur-3xl"
            />

            {/* Grid Pattern */}
            <div
                className="absolute inset-0 opacity-[0.02]"
                style={{
                    backgroundImage: `
            linear-gradient(rgba(255,255,255,0.1) 1px, transparent 1px),
            linear-gradient(90deg, rgba(255,255,255,0.1) 1px, transparent 1px)
          `,
                    backgroundSize: '50px 50px',
                }}
            />
        </div>
    );
}

// Welcome Animation
function WelcomeAnimation({ onComplete }) {
    useEffect(() => {
        const timer = setTimeout(() => {
            sessionStorage.setItem('welcomeShown', 'true');
            onComplete();
        }, 2500);
        return () => clearTimeout(timer);
    }, [onComplete]);

    return (
        <motion.div
            initial={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.5 }}
            className="fixed inset-0 z-[100] flex items-center justify-center"
            style={{
                background: 'linear-gradient(135deg, hsl(222 47% 6%) 0%, hsl(222 47% 8%) 100%)',
            }}
        >
            <div className="text-center px-4">
                <motion.div
                    initial={{ scale: 0, rotate: -180 }}
                    animate={{ scale: 1, rotate: 0 }}
                    transition={{ duration: 0.8, ease: [0.23, 1, 0.32, 1] }}
                    className="relative inline-block mb-6"
                >
                    <div className="w-20 h-20 md:w-24 md:h-24 rounded-2xl bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center shadow-2xl shadow-cyan-500/50">
                        <Sparkles className="w-10 h-10 md:w-12 md:h-12 text-white" />
                    </div>
                    <motion.div
                        animate={{ rotate: 360 }}
                        transition={{ duration: 10, repeat: Infinity, ease: 'linear' }}
                        className="absolute inset-0 rounded-2xl border-2 border-dashed border-cyan-400/30"
                        style={{ transform: 'scale(1.2)' }}
                    />
                </motion.div>

                <motion.h1
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.4, duration: 0.6 }}
                    className="text-3xl md:text-4xl font-bold mb-2"
                >
                    <span className="gradient-text">BizControl</span>
                </motion.h1>

                <motion.p
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ delay: 0.6, duration: 0.6 }}
                    className="text-muted-foreground text-base md:text-lg"
                >
                    Sistema Premium de Gestión Económica
                </motion.p>

                <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: '100%' }}
                    transition={{ delay: 0.8, duration: 1.5, ease: [0.23, 1, 0.32, 1] }}
                    className="h-1 bg-gradient-to-r from-cyan-500 via-violet-500 to-emerald-500 rounded-full mt-8 max-w-xs mx-auto"
                />
            </div>
        </motion.div>
    );
}

export default function MainLayout() {
    const location = useLocation();
    const [isDark, setIsDark] = useState(true);
    const [showWelcome, setShowWelcome] = useState(() => {
        // Solo mostrar welcome animation una vez por sesión
        return !sessionStorage.getItem('welcomeShown');
    });
    const isMobile = useIsMobile();
    // FIX 2026-09-26: isCollapsed elevado desde Sidebar para que el contenido
    // gane espacio al colapsar la barra (w-72 -> w-20 = 208px liberados).
    // Sin esto, <main> mantenia lg:ml-72 fijo y quedaba un hueco vacio.
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);



    // Toggle theme
    const toggleTheme = () => {
        setIsDark(!isDark);
        document.documentElement.classList.toggle('dark');
    };

    // Initialize dark mode
    useEffect(() => {
        document.documentElement.classList.add('dark');
    }, []);

    // FIX 2026-11-30: cierre GLOBAL de modales con Escape.
    // Cubre los pop-ups que no comparten ModalOverlay (devoluciones, divisas,
    // salarios, nuevo producto, nuevo usuario, cerrar sesión). Busca el overlay
    // visible más arriba en el DOM y pulsa su botón de cierre (X) o "Cancelar".
    useEffect(() => {
        const onKey = (e) => {
            if (e.key !== 'Escape' && e.key !== 'Esc' && e.keyCode !== 27) return;
            const overlays = [...document.querySelectorAll('div.fixed.inset-0')].filter(el => {
                const cs = getComputedStyle(el);
                if (cs.display === 'none' || cs.visibility === 'hidden' || cs.pointerEvents === 'none') return false;
                if (cs.zIndex && Number(cs.zIndex) < 10) return false;
                const r = el.getBoundingClientRect();
                return r.width > 120 && r.height > 120;
            });
            if (!overlays.length) return;
            const top = overlays[overlays.length - 1];
            const buttons = [...top.querySelectorAll('button')];
            const closeBtn = buttons.find(b => !(b.innerText || '').trim() && b.querySelector('svg'))
                || buttons.find(b => /^(cancelar|cerrar|volver|close|cancel)$/i.test((b.innerText || '').trim()));
            if (closeBtn) {
                e.stopPropagation();
                closeBtn.click();
            }
        };
        document.addEventListener('keydown', onKey, true);
        return () => document.removeEventListener('keydown', onKey, true);
    }, []);

    const isNexus = location.pathname.startsWith('/nexus');

    return (
        <div className={cn(
            isNexus ? 'h-screen max-h-screen overflow-hidden' : 'min-h-screen',
            'transition-colors duration-500 flex',
            isDark ? 'dark' : ''
        )}>
            {/* Welcome Animation */}
            {/* Background */}
            <AnimatedBackground />

            {/* Sidebar */}
            <Sidebar
                isDark={isDark}
                toggleTheme={toggleTheme}
                isCollapsed={sidebarCollapsed}
                setIsCollapsed={setSidebarCollapsed}
            />

            {/* Main Content */}
            <main className={cn(
                'transition-all duration-500 flex-1',
                isNexus ? 'h-screen max-h-screen overflow-hidden flex flex-col' : 'min-h-screen overflow-x-hidden',
                // En móvil: padding-top para el botón de menú, sin margin-left
                // En desktop: margin-left sigue al sidebar: w-72 expandido,
                // w-20 colapsado (FIX 2026-09-26: el contenido gana 208px)
                'pt-16 lg:pt-0',
                sidebarCollapsed ? 'lg:ml-20' : 'lg:ml-72'
            )}>
                <div className={cn(
                    'w-full max-w-full',
                    isNexus ? 'p-2 sm:p-3 lg:p-4 flex-1 flex flex-col min-h-0 h-full overflow-hidden' : 'p-3 sm:p-4 lg:p-8'
                )}>
                    <Header />

                    <div className={isNexus ? 'flex-1 min-h-0 w-full h-full flex flex-col relative overflow-hidden' : ''}>
                        <Outlet />
                    </div>
                    <FundPrompt />
                </div>
            </main>
        </div>
    );
}
