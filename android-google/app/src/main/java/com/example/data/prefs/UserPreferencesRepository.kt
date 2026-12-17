package com.example.data.prefs

import android.content.Context
import android.provider.Settings
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.example.data.model.TrustedPeerRecord
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID

private val Context.dataStore: DataStore<Preferences> by preferencesDataStore(name = "landrop_prefs")

private const val IDENTITY_PREFS = "device_identity"
private const val IDENTITY_KEY_DEVICE_CODE = "device_code"
private const val IDENTITY_SALT = "lanlink-device-code-v1:"

data class UserProfile(
    val deviceCode: String,
    val nickname: String,
    val isOnboarded: Boolean,
    val avatarColorIndex: Int,
    val messageSoundEnabled: Boolean,
    val backgroundServiceEnabled: Boolean,
    val notificationsEnabled: Boolean,
)

class UserPreferencesRepository(private val context: Context) {

    private val identityPrefs by lazy {
        context.getSharedPreferences(IDENTITY_PREFS, Context.MODE_PRIVATE)
    }

    private val trustJson = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private object Keys {
        val DEVICE_CODE = stringPreferencesKey("device_code")
        val NICKNAME = stringPreferencesKey("nickname")
        val IS_ONBOARDED = booleanPreferencesKey("is_onboarded")
        val AVATAR_COLOR_INDEX = intPreferencesKey("avatar_color_index")
        val MESSAGE_SOUND_ENABLED = booleanPreferencesKey("message_sound_enabled")
        val BACKGROUND_SERVICE_ENABLED = booleanPreferencesKey("background_service_enabled")
        val NOTIFICATIONS_ENABLED = booleanPreferencesKey("notifications_enabled")
        val TRUSTED_PEERS = stringPreferencesKey("trusted_peers")
        val PEER_ALIASES = stringPreferencesKey("peer_aliases")
    }

    val userProfileFlow: Flow<UserProfile> = context.dataStore.data.map { prefs ->
        UserProfile(
            deviceCode = prefs[Keys.DEVICE_CODE].orEmpty(),
            nickname = prefs[Keys.NICKNAME].orEmpty(),
            isOnboarded = prefs[Keys.IS_ONBOARDED] ?: false,
            avatarColorIndex = prefs[Keys.AVATAR_COLOR_INDEX] ?: 0,
            messageSoundEnabled = prefs[Keys.MESSAGE_SOUND_ENABLED] ?: true,
            backgroundServiceEnabled = prefs[Keys.BACKGROUND_SERVICE_ENABLED] ?: true,
            notificationsEnabled = prefs[Keys.NOTIFICATIONS_ENABLED] ?: true,
        )
    }

    suspend fun ensureDeviceCodeInitialized(): UserProfile {
        val current = userProfileFlow.first()
        if (current.deviceCode.length == 9) {
            syncIdentityAnchor(current.deviceCode)
            return current
        }

        val restored = identityPrefs.getString(IDENTITY_KEY_DEVICE_CODE, null)
            ?.takeIf { it.length == 9 }
        val generatedCode = restored ?: deriveDeviceCode()
        val colorIndex = SecureRandom().nextInt(6)
        context.dataStore.edit { prefs ->
            if (prefs[Keys.DEVICE_CODE]?.length != 9) {
                prefs[Keys.DEVICE_CODE] = generatedCode
            }
            if (prefs[Keys.AVATAR_COLOR_INDEX] == null) {
                prefs[Keys.AVATAR_COLOR_INDEX] = colorIndex
            }
        }
        syncIdentityAnchor(generatedCode)
        return userProfileFlow.first()
    }

    /** 恢复用户提供的完整设备码，DataStore 与备份锚点同步写入。 */
    suspend fun restoreDeviceCode(deviceCode: String): UserProfile {
        val normalized = deviceCode.trim().filter { it.isDigit() }
        require(normalized.length == 9) { "device code must be 9 digits" }
        context.dataStore.edit { prefs -> prefs[Keys.DEVICE_CODE] = normalized }
        syncIdentityAnchor(normalized)
        return userProfileFlow.first()
    }

    /** Android 8+ 的 ANDROID_ID 在同一签名、同一用户下重装不变。 */
    private fun deriveDeviceCode(): String {
        val androidId = runCatching {
            Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
        }.getOrNull()
        val seed = androidId?.takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString()
        val digest = MessageDigest.getInstance("SHA-256")
            .digest((IDENTITY_SALT + seed).toByteArray(Charsets.UTF_8))
        var value = 0L
        for (index in 0 until 8) {
            value = (value shl 8) or (digest[index].toLong() and 0xffL)
        }
        return (100_000_000L + (value % 900_000_000L)).toString()
    }

    private fun syncIdentityAnchor(deviceCode: String) {
        identityPrefs.edit()
            .putString(IDENTITY_KEY_DEVICE_CODE, deviceCode)
            .commit()
    }

    suspend fun completeOnboarding(nickname: String) {
        val trimmed = nickname.trim()
        require(trimmed.isNotEmpty())
        ensureDeviceCodeInitialized()
        context.dataStore.edit { prefs ->
            prefs[Keys.NICKNAME] = trimmed
            prefs[Keys.IS_ONBOARDED] = true
        }
    }

    suspend fun updateNickname(nickname: String) {
        val trimmed = nickname.trim()
        if (trimmed.isEmpty()) return
        context.dataStore.edit { prefs ->
            prefs[Keys.NICKNAME] = trimmed
        }
    }

    suspend fun updateMessageSoundEnabled(enabled: Boolean) {
        context.dataStore.edit { prefs ->
            prefs[Keys.MESSAGE_SOUND_ENABLED] = enabled
        }
    }

    suspend fun updateBackgroundServiceEnabled(enabled: Boolean) {
        context.dataStore.edit { prefs ->
            prefs[Keys.BACKGROUND_SERVICE_ENABLED] = enabled
        }
    }

    suspend fun updateNotificationsEnabled(enabled: Boolean) {
        context.dataStore.edit { prefs ->
            prefs[Keys.NOTIFICATIONS_ENABLED] = enabled
        }
    }

    /** 清除偏好数据（设置、信任设备）；设备身份锚点保留，便于重装恢复。 */
    suspend fun clearAll() {
        context.dataStore.edit { prefs -> prefs.clear() }
    }

    val trustedPeersFlow: Flow<List<TrustedPeerRecord>> = context.dataStore.data.map { prefs ->
        parseTrustedPeers(prefs[Keys.TRUSTED_PEERS])
    }

    val peerAliasesFlow: Flow<Map<String, String>> = context.dataStore.data.map { prefs ->
        parsePeerAliases(prefs[Keys.PEER_ALIASES])
    }

    /** 设置设备别名，传空字符串表示清除 */
    suspend fun setPeerAlias(deviceCode: String, alias: String) {
        if (deviceCode.isBlank()) return
        val trimmed = alias.trim()
        context.dataStore.edit { prefs ->
            val aliases = parsePeerAliases(prefs[Keys.PEER_ALIASES]).toMutableMap()
            if (trimmed.isEmpty()) aliases.remove(deviceCode) else aliases[deviceCode] = trimmed
            prefs[Keys.PEER_ALIASES] = trustJson.encodeToString(
                MapSerializer(String.serializer(), String.serializer()),
                aliases,
            )
        }
    }

    private fun parsePeerAliases(raw: String?): Map<String, String> {
        if (raw.isNullOrBlank()) return emptyMap()
        return runCatching {
            trustJson.decodeFromString(
                MapSerializer(String.serializer(), String.serializer()),
                raw,
            )
        }.getOrDefault(emptyMap())
    }

    suspend fun setTrustLevel(
        deviceCode: String,
        nickname: String,
        level: Int,
    ): List<TrustedPeerRecord> {
        if (deviceCode.isBlank()) return trustedPeersFlow.first()
        var result = emptyList<TrustedPeerRecord>()
        context.dataStore.edit { prefs ->
            val list = parseTrustedPeers(prefs[Keys.TRUSTED_PEERS]).toMutableList()
            if (level <= 0) {
                list.removeAll { it.deviceCode == deviceCode }
            } else {
                val index = list.indexOfFirst { it.deviceCode == deviceCode }
                val name = nickname.ifBlank {
                    list.getOrNull(index)?.nickname ?: ""
                }
                val record = TrustedPeerRecord(deviceCode = deviceCode, nickname = name, level = level)
                if (index >= 0) list[index] = record else list.add(record)
            }
            result = list.sortedBy { it.nickname }
            prefs[Keys.TRUSTED_PEERS] =
                trustJson.encodeToString(ListSerializer(TrustedPeerRecord.serializer()), result)
        }
        return result
    }

    private fun parseTrustedPeers(raw: String?): List<TrustedPeerRecord> {
        if (raw.isNullOrBlank()) return emptyList()
        return runCatching {
            trustJson.decodeFromString(ListSerializer(TrustedPeerRecord.serializer()), raw)
        }.getOrDefault(emptyList())
    }
}
