# LocalHttpServer.sendContinueIfExpected() writes "100 Continue" through this private field (by reflection).
-keepclassmembers class fi.iki.elonen.NanoHTTPD$HTTPSession {
  java.io.OutputStream outputStream;
}
