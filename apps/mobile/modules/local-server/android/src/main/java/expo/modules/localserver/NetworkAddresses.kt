package expo.modules.localserver

import java.net.Inet4Address
import java.net.NetworkInterface

/** One reachable IPv4 address of the phone. */
data class LocalAddress(val iface: String, val ip: String, val kind: String)

object NetworkAddresses {
  private val hotspotPrefixes = listOf("ap", "swlan", "softap", "wlan1", "wlan2", "wigig", "p2p")
  private val cellularPrefixes = listOf("rmnet", "ccmni", "pdp", "v4-", "clat", "seth", "usb_rmnet")
  private val ignoredPrefixes = listOf("lo", "dummy", "tun", "ipsec", "ifb", "sit", "ip6", "teql")

  fun kindOf(name: String): String {
    val n = name.lowercase()
    return when {
      hotspotPrefixes.any { n.startsWith(it) } -> "hotspot"
      n.startsWith("wlan") -> "wifi"
      n.startsWith("eth") -> "ethernet"
      n.startsWith("rndis") || n.startsWith("usb") || n.startsWith("ncm") -> "usb"
      n.startsWith("bt-pan") -> "bluetooth"
      cellularPrefixes.any { n.startsWith(it) } -> "cellular"
      else -> "other"
    }
  }

  private fun rank(kind: String) = when (kind) {
    "hotspot" -> 0
    "wifi" -> 1
    "ethernet" -> 2
    "usb" -> 3
    "bluetooth" -> 4
    "other" -> 5
    else -> 6 // cellular: almost never reachable from a laptop, list it last
  }

  /** Up, non-loopback IPv4 addresses; hotspot first, then Wi-Fi, then the rest. */
  fun list(): List<LocalAddress> {
    val out = mutableListOf<LocalAddress>()
    val ifaces = try { NetworkInterface.getNetworkInterfaces() } catch (e: Exception) { null } ?: return out
    for (ni in ifaces.toList()) {
      try {
        if (!ni.isUp || ni.isLoopback) continue
        val name = ni.name ?: continue
        if (ignoredPrefixes.any { name.lowercase().startsWith(it) }) continue
        for (addr in ni.inetAddresses.toList()) {
          if (addr !is Inet4Address || addr.isLoopbackAddress || addr.isLinkLocalAddress) continue
          val ip = addr.hostAddress ?: continue
          out.add(LocalAddress(name, ip, kindOf(name)))
        }
      } catch (_: Exception) {
        // Interfaces can disappear while we enumerate them (hotspot toggled); skip.
      }
    }
    return out.sortedWith(compareBy({ rank(it.kind) }, { it.iface }, { it.ip }))
  }
}
