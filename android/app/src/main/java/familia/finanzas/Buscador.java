package familia.finanzas;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/** Busca en el Wi-Fi la PC que tiene abierta la aplicación. Se ejecuta fuera del hilo principal. */
final class Buscador {
    private Buscador() {}

    static boolean responde(String base, int espera) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base + "/api/estado").openConnection(java.net.Proxy.NO_PROXY);
            c.setConnectTimeout(espera);
            c.setReadTimeout(3000);
            c.setInstanceFollowRedirects(false);
            if (c.getResponseCode() != 200) return false;
            byte[] b = new byte[512];
            int n = 0, r;
            try (InputStream in = c.getInputStream()) {
                while (n < b.length && (r = in.read(b, n, b.length - n)) > 0) n += r;
            }
            return new String(b, 0, n, StandardCharsets.UTF_8).contains("\"app\":\"finanzas-familiares\"");
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    static List<String> buscar() {
        Set<String> candidatas = new LinkedHashSet<>();
        try {
            for (NetworkInterface red : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!red.isUp() || red.isLoopback()) continue;
                for (InterfaceAddress ia : red.getInterfaceAddresses()) {
                    InetAddress a = ia.getAddress();
                    if (!(a instanceof Inet4Address) || !a.isSiteLocalAddress()) continue;
                    String ip = a.getHostAddress();
                    String prefijo = ip.substring(0, ip.lastIndexOf('.') + 1);
                    for (int i = 1; i < 255; i++) if (!ip.equals(prefijo + i)) candidatas.add("http://" + prefijo + i + ":" + Direccion.PUERTO);
                }
            }
        } catch (Exception e) {
            return Collections.emptyList();
        }
        List<String> halladas = Collections.synchronizedList(new ArrayList<>());
        ExecutorService hilos = Executors.newFixedThreadPool(48);
        for (String c : candidatas) hilos.execute(() -> { if (responde(c, 1200)) halladas.add(c); });
        hilos.shutdown();
        try {
            hilos.awaitTermination(25, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        hilos.shutdownNow();
        synchronized (halladas) { return new ArrayList<>(halladas); }
    }
}
