package familia.finanzas;

/** Convierte lo que escribe la persona en la dirección de la PC. Solo admite la red local. */
final class Direccion {
    static final int PUERTO = 8420;

    private Direccion() {}

    /** Devuelve "http://a.b.c.d:puerto", o null si no es una dirección de la red de casa. */
    static String normalizar(String texto) {
        if (texto == null) return null;
        String t = texto.trim().toLowerCase(java.util.Locale.ROOT);
        if (t.startsWith("http://")) t = t.substring(7);
        while (t.endsWith("/")) t = t.substring(0, t.length() - 1);
        int puerto = PUERTO;
        int dosPuntos = t.indexOf(':');
        if (dosPuntos >= 0) {
            String p = t.substring(dosPuntos + 1);
            if (!p.matches("\\d{1,5}")) return null;
            puerto = Integer.parseInt(p);
            if (puerto < 1 || puerto > 65535) return null;
            t = t.substring(0, dosPuntos);
        }
        if (!t.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return null;
        String[] s = t.split("\\.");
        int[] n = new int[4];
        for (int i = 0; i < 4; i++) {
            n[i] = Integer.parseInt(s[i]);
            if (n[i] > 255) return null;
        }
        boolean local = n[0] == 10 || (n[0] == 172 && n[1] >= 16 && n[1] <= 31) || (n[0] == 192 && n[1] == 168);
        return local ? "http://" + n[0] + "." + n[1] + "." + n[2] + "." + n[3] + ":" + puerto : null;
    }
}
