package familia.finanzas;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.List;

/** Muestra la aplicación que vive en la PC de casa y se encarga de encontrarla. Aquí no se guarda ningún dato financiero. */
public class Principal extends Activity {
    private static final int GUARDAR = 1;
    private static final String CERRAR_VENTANA =
            "(()=>{const v=document.querySelectorAll('dialog[open]');if(!v.length)return 0;v[v.length-1].close();return 1})()";

    private SharedPreferences ajustes;
    private FrameLayout raiz;
    private WebView web;
    private String base;       // dirección de la PC en uso
    private String descarga;   // archivo que espera la elección de destino

    @Override protected void onCreate(Bundle estado) {
        super.onCreate(estado);
        ajustes = getSharedPreferences("ajustes", MODE_PRIVATE);
        raiz = new FrameLayout(this);
        setContentView(raiz);
        if (estado != null) descarga = estado.getString("descarga");
        base = Direccion.normalizar(ajustes.getString("direccion", null));
        if (base == null) mostrarConexion("Busca la PC donde está instalada la aplicación. Debe estar encendida, con la aplicación abierta y en el mismo Wi-Fi que este celular.");
        else abrir(base);
    }

    // ---------- Aplicación ----------
    @SuppressLint("SetJavaScriptEnabled")
    private void abrir(String direccion) {
        base = direccion;
        cerrarWeb();
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " FinanzasAndroid/1");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !esDeLaPc(r.getUrl()); // nunca sale de la PC de casa
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame() && v == web) {
                    mostrarConexion("No se pudo conectar con la PC. Revisa que esté encendida, con la aplicación abierta y en el mismo Wi-Fi.");
                }
            }
            // Si el sistema cierra el motor web (por ejemplo, por falta de memoria), la aplicación sigue viva.
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                if (v == web) mostrarConexion("La pantalla se cerró inesperadamente. Tus datos están a salvo en la PC: toca Conectar para continuar.");
                return true;
            }
        });
        web.setDownloadListener((url, agente, disposicion, tipo, tamano) -> {
            if (!esDeLaPc(Uri.parse(url))) return;
            descarga = url;
            boolean csv = Uri.parse(url).getPath().endsWith(".csv");
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(csv ? "text/csv" : "application/octet-stream")
                    .putExtra(Intent.EXTRA_TITLE, csv ? "movimientos.csv" : "finanzas-respaldo.db"), GUARDAR);
        });
        raiz.removeAllViews();
        raiz.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.loadUrl(base + "/");
    }

    private boolean esDeLaPc(Uri u) {
        return base != null && base.equals(u.getScheme() + "://" + u.getEncodedAuthority());
    }

    private void cerrarWeb() {
        if (web == null) return;
        raiz.removeView(web);
        web.destroy();
        web = null;
    }

    // ---------- Conexión ----------
    private void mostrarConexion(String mensaje) {
        cerrarWeb();
        raiz.removeAllViews();
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_VERTICAL);
        int m = dp(24);
        col.setPadding(m, m, m, m);

        TextView titulo = new TextView(this);
        titulo.setText("Finanzas familiares");
        titulo.setTextSize(26);
        TextView texto = new TextView(this);
        texto.setText(mensaje);
        texto.setTextSize(16);
        texto.setPadding(0, dp(12), 0, dp(20));

        Button buscar = new Button(this);
        buscar.setText("Buscar mi PC");
        buscar.setAllCaps(false);
        TextView o = new TextView(this);
        o.setText("O escribe la dirección que aparece en la ventana de la PC:");
        o.setTextSize(16);
        o.setPadding(0, dp(24), 0, 0);
        EditText campo = new EditText(this);
        campo.setHint("192.168.1.5");
        campo.setContentDescription("Dirección de la PC");
        campo.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        campo.setSingleLine(true);
        String guardada = ajustes.getString("direccion", "");
        campo.setText(guardada.replace("http://", "").replace(":" + Direccion.PUERTO, ""));
        Button conectar = new Button(this);
        conectar.setText("Conectar");
        conectar.setAllCaps(false);

        buscar.setOnClickListener(v -> {
            ocupado(texto, "Buscando en el Wi-Fi…", buscar, conectar);
            new Thread(() -> {
                List<String> halladas = Buscador.buscar();
                alTerminar(texto, () -> {
                    listo(buscar, conectar);
                    if (halladas.isEmpty()) texto.setText("No encontré la PC. Revisa que la aplicación esté abierta, que ambos usen el mismo Wi-Fi y que Windows permita a Node.js las redes privadas.");
                    else elegir(halladas, texto);
                });
            }).start();
        });
        conectar.setOnClickListener(v -> {
            String d = Direccion.normalizar(campo.getText().toString());
            if (d == null) { texto.setText("Escribe una dirección de tu red de casa, por ejemplo 192.168.1.5"); return; }
            ocupado(texto, "Conectando…", buscar, conectar);
            new Thread(() -> {
                boolean ok = Buscador.responde(d, 5000);
                alTerminar(texto, () -> {
                    listo(buscar, conectar);
                    if (ok) usar(d); else texto.setText("La PC no respondió en " + d.substring(7) + ". Revisa la dirección y que la aplicación esté abierta.");
                });
            }).start();
        });

        col.addView(titulo);
        col.addView(texto);
        col.addView(buscar);
        col.addView(o);
        col.addView(campo);
        col.addView(conectar);
        ScrollView sv = new ScrollView(this);
        sv.setFillViewport(true);
        sv.addView(col);
        raiz.addView(sv);
    }

    private void elegir(List<String> halladas, TextView texto) {
        String[] nombres = new String[halladas.size()];
        for (int i = 0; i < nombres.length; i++) nombres[i] = halladas.get(i).substring(7);
        texto.setText("Comprueba que sea la dirección que aparece en la ventana de tu PC antes de escribir tu contraseña.");
        new AlertDialog.Builder(this)
                .setTitle("¿Es esta tu PC?")
                .setItems(nombres, (d, i) -> usar(halladas.get(i)))
                .setNegativeButton("Cancelar", null)
                .show();
    }

    private void usar(String direccion) {
        ajustes.edit().putString("direccion", direccion).apply();
        abrir(direccion);
    }

    private void ocupado(TextView texto, String mensaje, View... botones) {
        texto.setText(mensaje);
        for (View b : botones) b.setEnabled(false);
    }
    private void listo(View... botones) { for (View b : botones) b.setEnabled(true); }

    /** Ejecuta en pantalla solo si la pantalla que lo pidió sigue visible. */
    private void alTerminar(View origen, Runnable r) {
        runOnUiThread(() -> { if (!isFinishing() && !isDestroyed() && origen.isAttachedToWindow()) r.run(); });
    }
    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }

    // ---------- Descargas ----------
    @Override protected void onActivityResult(int codigo, int resultado, Intent datos) {
        super.onActivityResult(codigo, resultado, datos);
        String url = descarga;
        descarga = null;
        if (codigo != GUARDAR || resultado != RESULT_OK || datos == null || datos.getData() == null || url == null) return;
        Uri destino = datos.getData();
        String sesion = CookieManager.getInstance().getCookie(url);
        new Thread(() -> {
            String aviso;
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection(java.net.Proxy.NO_PROXY);
                c.setConnectTimeout(5000);
                c.setReadTimeout(30000);
                c.setInstanceFollowRedirects(false);
                if (sesion != null) c.setRequestProperty("Cookie", sesion);
                if (c.getResponseCode() != 200) throw new IOException("respuesta " + c.getResponseCode());
                try (InputStream in = c.getInputStream(); OutputStream out = getContentResolver().openOutputStream(destino, "wt")) {
                    if (out == null) throw new IOException("sin destino");
                    byte[] b = new byte[16384];
                    for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
                }
                aviso = "Archivo guardado";
            } catch (Exception e) {
                aviso = "No se pudo guardar el archivo. Inténtalo de nuevo.";
            }
            String a = aviso;
            runOnUiThread(() -> Toast.makeText(getApplicationContext(), a, Toast.LENGTH_LONG).show());
        }).start();
    }

    // ---------- Ciclo de vida ----------
    @Override @SuppressWarnings("deprecation") public void onBackPressed() {
        if (web == null) { super.onBackPressed(); return; }
        WebView w = web;
        w.evaluateJavascript(CERRAR_VENTANA, r -> {
            if ("1".equals(r) || w != web) return;
            if (w.canGoBack()) w.goBack(); else finish();
        });
    }
    @Override protected void onSaveInstanceState(Bundle s) { super.onSaveInstanceState(s); s.putString("descarga", descarga); }
    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); if (web != null) web.onPause(); }
    @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); }
    @Override protected void onDestroy() { cerrarWeb(); super.onDestroy(); }
}
