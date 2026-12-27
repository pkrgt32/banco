package familia.finanzas;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class DireccionTest {
    @Test public void aceptaRedLocal() {
        assertEquals("http://192.168.1.5:8420", Direccion.normalizar(" 192.168.1.5 "));
        assertEquals("http://192.168.1.5:9000", Direccion.normalizar("http://192.168.1.5:9000/"));
        assertEquals("http://10.0.2.2:8420", Direccion.normalizar("10.0.2.2"));
        assertEquals("http://172.16.0.9:8420", Direccion.normalizar("172.16.0.9"));
    }

    @Test public void rechazaLoDemas() {
        for (String s : new String[] {null, "", "hola", "8.8.8.8", "172.32.0.1", "192.168.1", "192.168.1.256", "192.168.1.5:0", "192.168.1.5:99999", "192.168.1.5@malo.example", "https://192.168.1.5", "192.168.1.5/otra"})
            assertNull(s, Direccion.normalizar(s));
    }
}
