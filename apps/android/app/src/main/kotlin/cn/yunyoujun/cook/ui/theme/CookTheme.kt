package cn.yunyoujun.cook.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import cn.yunyoujun.cook.data.local.AppThemeMode

private val LeafGreenLight = Color(0xFF2E7D32)
private val LeafGreenDark = Color(0xFF81C784)
private val KitchenAmberLight = Color(0xFFD97706)
private val KitchenAmberDark = Color(0xFFFBBF24)

private val LightColors = lightColorScheme(
    primary = LeafGreenLight,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFD7F0D4),
    onPrimaryContainer = Color(0xFF0A3912),
    secondary = Color(0xFF526350),
    secondaryContainer = Color(0xFFE5EFE2),
    onSecondaryContainer = Color(0xFF1F2D1D),
    tertiary = KitchenAmberLight,
    onTertiary = Color.White,
    tertiaryContainer = Color(0xFFFFE7C2),
    onTertiaryContainer = Color(0xFF432100),
    background = Color(0xFFF7F9F4),
    surface = Color(0xFFF7F9F4),
    surfaceContainerLowest = Color.White,
    surfaceContainerLow = Color.White,
    surfaceContainer = Color(0xFFF0F4EC),
    surfaceContainerHigh = Color(0xFFE8EDE3),
    surfaceVariant = Color(0xFFE5EAE0),
    outlineVariant = Color(0xFFD5DDD0),
)

private val DarkColors = darkColorScheme(
    primary = LeafGreenDark,
    onPrimary = Color(0xFF0A3912),
    primaryContainer = Color(0xFF1E4D22),
    onPrimaryContainer = Color(0xFFC8EBC5),
    secondary = Color(0xFFB9CCB4),
    secondaryContainer = Color(0xFF2D382B),
    onSecondaryContainer = Color(0xFFD5E8D0),
    tertiary = KitchenAmberDark,
    onTertiary = Color(0xFF3E2200),
    tertiaryContainer = Color(0xFF593400),
    onTertiaryContainer = Color(0xFFFFDDA9),
    background = Color(0xFF10130F),
    surface = Color(0xFF10130F),
    surfaceContainerLowest = Color(0xFF0B0E0A),
    surfaceContainerLow = Color(0xFF181D16),
    surfaceContainer = Color(0xFF1E241C),
    surfaceContainerHigh = Color(0xFF262D23),
    surfaceVariant = Color(0xFF2A3127),
    outlineVariant = Color(0xFF3B4337),
)

@Composable
fun CookTheme(
    themeMode: AppThemeMode = AppThemeMode.SYSTEM,
    content: @Composable () -> Unit,
) {
    val isDark = when (themeMode) {
        AppThemeMode.SYSTEM -> isSystemInDarkTheme()
        AppThemeMode.LIGHT -> false
        AppThemeMode.DARK -> true
    }
    MaterialTheme(
        colorScheme = if (isDark) DarkColors else LightColors,
        content = content,
    )
}
