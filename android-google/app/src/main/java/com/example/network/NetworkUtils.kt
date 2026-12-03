package com.example.network

import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface

object NetworkUtils {

    /**
     * 与 PC 端 deviceCode() 保持一致：取前 8 位并格式化为 XXXX-XXXX。
     */
    fun formatDeviceCode(raw: String): String {
        val cleaned = raw.replace("-", "").uppercase()
        val code = if (cleaned.length >= 8) cleaned.take(8) else cleaned.padEnd(8, '0')
        return "${code.take(4)}-${code.takeLast(4)}"
    }

    fun getLocalIpv4Addresses(): List<String> {
        val prioritized = mutableListOf<Pair<Int, String>>()
        try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return emptyList()
            while (interfaces.hasMoreElements()) {
                val iface = interfaces.nextElement()
                if (!iface.isUp || iface.isLoopback || iface.isVirtual) continue
                val name = iface.name.lowercase()
                val priority = when {
                    name.startsWith("wlan") -> 0
                    name.startsWith("eth") -> 1
                    name.startsWith("ap") || name.startsWith("swlan") -> 2
                    else -> 3
                }
                val addrs = iface.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (!addr.isLoopbackAddress && addr is Inet4Address) {
                        addr.hostAddress?.let { prioritized.add(priority to it) }
                    }
                }
            }
        } catch (_: Exception) {
        }
        return prioritized.sortedBy { it.first }.map { it.second }.distinct()
    }

    fun getBroadcastAddresses(): List<InetAddress> {
        val result = linkedSetOf<InetAddress>()
        try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return listOf(InetAddress.getByName("255.255.255.255"))
            while (interfaces.hasMoreElements()) {
                val iface = interfaces.nextElement()
                if (!iface.isUp || iface.isLoopback) continue
                for (ifaceAddr in iface.interfaceAddresses) {
                    val broadcast = ifaceAddr.broadcast
                    if (broadcast is Inet4Address) {
                        result.add(broadcast)
                    }
                }
            }
        } catch (_: Exception) {
        }
        try {
            result.add(InetAddress.getByName("255.255.255.255"))
        } catch (_: Exception) {
        }
        return result.toList()
    }
}
