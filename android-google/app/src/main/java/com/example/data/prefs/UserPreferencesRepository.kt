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
        if (current.deviceCode.length == 9) return current

        val random = SecureRandom()
        val generatedCode = (100_000_000 + random.nextInt(900_000_000)).toString()
        val colorIndex = random.nextInt(6)
        context.dataStore.edit { prefs ->
            if (prefs[Keys.DEVICE_CODE].isNullOrBlank()) {
                prefs[Keys.DEVICE_CODE] = generatedCode
            }
            if (prefs[Keys.AVATAR_COLOR_INDEX] == null) {
                prefs[Keys.AVATAR_COLOR_INDEX] = colorIndex
            }
        }
        return userProfileFlow.first()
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

    /** 清除全部偏好数据（设备身份、设置、信任设备） */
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
