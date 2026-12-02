import React, { createContext, useContext, useState, useEffect } from 'react';

const CartContext = createContext();

export const useCart = () => useContext(CartContext);

// Helper para detectar IDs temporales
const isTempId = (id) => {
    if (!id) return true;
    const strId = String(id);
    return strId.startsWith('session_') || strId.startsWith('temp_');
};

// Función para limpiar ventas con IDs temporales
const cleanSavedSales = (sales) => {
    if (!Array.isArray(sales)) return [];
    const cleaned = sales.filter(sale => {
        const hasTempItems = sale.items?.some(item => 
            isTempId(item.id) && isTempId(item.product_id)
        );
        return !hasTempItems;
    });
    const removedCount = sales.length - cleaned.length;
    if (removedCount > 0) {
        console.log(`🧹 Se eliminaron ${removedCount} venta(s) guardada(s) con IDs temporales`);
    }
    return cleaned;
};

export const CartProvider = ({ children }) => {
    const [cart, setCart] = useState(() => {
        try {
            const saved = localStorage.getItem('mch_cart');
            const parsed = saved ? JSON.parse(saved) : [];
            // Limpiar carrito de items con IDs temporales
            const cleaned = parsed.filter(item => !isTempId(item.id));
            const removed = parsed.length - cleaned.length;
            if (removed > 0) {
                console.log(`🧹 Se eliminaron ${removed} producto(s) con IDs temporales del carrito`);
            }
            return cleaned;
        } catch (e) { return []; }
    });

    const [savedSales, setSavedSales] = useState(() => {
        try {
            const saved = localStorage.getItem('mch_saved_sales');
            const parsed = saved ? JSON.parse(saved) : [];
            return cleanSavedSales(parsed);
        } catch (e) { return []; }
    });

    // Helper para validar si una sesión de edición es válida
const isValidEditingSession = (session) => {
    if (!session) return false;
    // Debe tener un sale_id válido
    if (!session.sale_id) return false;
    return true;
};

const [editingSession, setEditingSession] = useState(() => {
    try {
        const saved = localStorage.getItem('editing_session');
        const parsed = saved ? JSON.parse(saved) : null;
        // Solo mantener si es una sesión válida de edición
        return isValidEditingSession(parsed) ? parsed : null;
    } catch (e) { return null; }
});

    const [currentInventory, setCurrentInventory] = useState(
        localStorage.getItem('mch_inventory') || ''
    );

    // QA-07 (2026-12-01): descuento global del ticket (descuento por producto vive en item.discount)
    const [globalDiscount, setGlobalDiscountRaw] = useState(() => {
        const v = Number(localStorage.getItem('mch_cart_discount') || 0);
        return v > 0 ? v : 0;
    });
    const setGlobalDiscount = (v) => {
        const n = Math.max(0, Number(v) || 0);
        setGlobalDiscountRaw(n);
    };

    useEffect(() => {
        localStorage.setItem('mch_cart', JSON.stringify(cart));
    }, [cart]);

    useEffect(() => {
        localStorage.setItem('mch_cart_discount', String(globalDiscount || 0));
    }, [globalDiscount]);

    // Limpiar carrito de items con IDs temporales al iniciar
    useEffect(() => {
        setCart(prev => prev.filter(item => !isTempId(item.id)));
    }, []);

    useEffect(() => {
        localStorage.setItem('mch_saved_sales', JSON.stringify(savedSales));
    }, [savedSales]);

    // Limpiar ventas con IDs temporales al iniciar
    useEffect(() => {
        setSavedSales(prev => cleanSavedSales(prev));
    }, []);

    useEffect(() => {
        if (editingSession) {
            localStorage.setItem('editing_session', JSON.stringify(editingSession));
        } else {
            localStorage.removeItem('editing_session');
        }
    }, [editingSession]);

    useEffect(() => {
        localStorage.setItem('mch_inventory', currentInventory);
        // Sincroniza caché global (espec árbol habilitación: estado accesible offline/gates)
        try { window.dispatchEvent(new CustomEvent('mch_inventory_changed', { detail: currentInventory })); } catch (_) { /* noop */ }
    }, [currentInventory]);

    const addToCart = (product, quantity = 1, allowNegativeStock = true) => {
        // Validar stock en el inventario activo antes de agregar
        const stock = product.inventory?.[currentInventory] ?? 0;
        const existing = cart.find(item => item.id === product.id);
        const currentQtyInCart = existing ? existing.quantity : 0;
        
        // En Cuba / modo contingencia offline, si allowNegativeStock es false se bloquea, sino se permite vender en negativo
        if (!allowNegativeStock && (currentQtyInCart + quantity > stock)) {
            return { error: 'stock_insuficiente', product, stock, requested: currentQtyInCart + quantity };
        }
        setCart(prev => {
            const existing = prev.find(item => item.id === product.id);
            if (existing) {
                return prev.map(item =>
                    item.id === product.id
                        ? { ...item, quantity: item.quantity + quantity }
                        : item
                );
            }
            return [...prev, { ...product, quantity }];
        });
        return { success: true, warning: stock <= 0 ? 'negative_stock' : null };
    };

    const removeFromCart = (productId) => {
        setCart(prev => prev.filter(item => item.id !== productId));
    };

    const updateQuantity = (productId, quantity) => {
        if (quantity <= 0) {
            removeFromCart(productId);
            return;
        }
        setCart(prev => prev.map(item =>
            item.id === productId ? { ...item, quantity } : item
        ));
    };

    const clearCart = () => { setCart([]); setGlobalDiscountRaw(0); };

    // QA-07: el bruto menos descuentos por linea, menos descuento global del ticket
    const subtotal = cart.reduce((sum, item) => {
        const price = item.sale_price_manual || 0;
        return sum + (price * item.quantity);
    }, 0);
    const itemDiscountTotal = cart.reduce((sum, item) => {
        const gross = (item.sale_price_manual || 0) * (item.quantity || 0);
        return sum + Math.min(Math.max(0, Number(item.discount) || 0), gross);
    }, 0);
    const total = Math.max(0, Math.round((subtotal - itemDiscountTotal - (globalDiscount || 0)) * 100) / 100);

    return (
        <CartContext.Provider value={{
            cart,
            setCart,
            addToCart,
            removeFromCart,
            updateQuantity,
            clearCart,
            total,
            subtotal,
            itemDiscountTotal,
            globalDiscount,
            setGlobalDiscount,
            currentInventory,
            setCurrentInventory,
            savedSales,
            setSavedSales,
            editingSession,
            setEditingSession
        }}>
            {children}
        </CartContext.Provider>
    );
};
