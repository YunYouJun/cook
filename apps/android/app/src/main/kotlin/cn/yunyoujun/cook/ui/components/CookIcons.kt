package cn.yunyoujun.cook.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.unit.dp

/**
 * 轻量纯 Compose 矢量图标库：零额外 Maven 依赖，避免引入 material-icons-extended 增加 APK 体积。
 */
internal object CookIcons {
    private fun strokedIcon(name: String, block: ImageVector.Builder.() -> Unit): ImageVector =
        ImageVector.Builder(
            name = name,
            defaultWidth = 24.dp,
            defaultHeight = 24.dp,
            viewportWidth = 24f,
            viewportHeight = 24f,
        ).apply(block).build()

    private fun ImageVector.Builder.stroke(
        strokeWidth: Float = 1.8f,
        block: androidx.compose.ui.graphics.vector.PathBuilder.() -> Unit,
    ) = path(
        stroke = SolidColor(Color.Black),
        strokeLineWidth = strokeWidth,
        strokeLineCap = StrokeCap.Round,
        strokeLineJoin = StrokeJoin.Round,
        pathBuilder = block,
    )

    val Pan: ImageVector by lazy {
        strokedIcon("Pan") {
            stroke {
                moveTo(4f, 12f)
                lineTo(15f, 12f)
                curveTo(15f, 16.5f, 12.6f, 19f, 9.5f, 19f)
                curveTo(6.4f, 19f, 4f, 16.5f, 4f, 12f)
                close()
                moveTo(15f, 13f)
                lineTo(20.5f, 11.2f)
                moveTo(7.5f, 8.5f)
                curveTo(7.5f, 7.2f, 8.2f, 6.8f, 8.2f, 5.5f)
                moveTo(11f, 8.5f)
                curveTo(11f, 7.2f, 11.7f, 6.8f, 11.7f, 5.5f)
            }
        }
    }

    val Fridge: ImageVector by lazy {
        strokedIcon("Fridge") {
            stroke {
                moveTo(7f, 3f)
                lineTo(17f, 3f)
                curveTo(18.1f, 3f, 19f, 3.9f, 19f, 5f)
                lineTo(19f, 19f)
                curveTo(19f, 20.1f, 18.1f, 21f, 17f, 21f)
                lineTo(7f, 21f)
                curveTo(5.9f, 21f, 5f, 20.1f, 5f, 19f)
                lineTo(5f, 5f)
                curveTo(5f, 3.9f, 5.9f, 3f, 7f, 3f)
                close()
                moveTo(5f, 10f)
                lineTo(19f, 10f)
                moveTo(8.5f, 6.2f)
                lineTo(8.5f, 8f)
                moveTo(8.5f, 12.8f)
                lineTo(8.5f, 16f)
            }
        }
    }

    val Book: ImageVector by lazy {
        strokedIcon("Book") {
            stroke {
                moveTo(6f, 4f)
                lineTo(18f, 4f)
                curveTo(19.1f, 4f, 20f, 4.9f, 20f, 6f)
                lineTo(20f, 19f)
                curveTo(20f, 19.6f, 19.6f, 20f, 19f, 20f)
                lineTo(6.5f, 20f)
                curveTo(5.1f, 20f, 4f, 18.9f, 4f, 17.5f)
                lineTo(4f, 6f)
                curveTo(4f, 4.9f, 4.9f, 4f, 6f, 4f)
                close()
                moveTo(4f, 17.5f)
                curveTo(4f, 16.4f, 4.9f, 15.5f, 6f, 15.5f)
                lineTo(20f, 15.5f)
                moveTo(8.5f, 8.5f)
                lineTo(15.5f, 8.5f)
                moveTo(8.5f, 11.8f)
                lineTo(13.5f, 11.8f)
            }
        }
    }

    val Person: ImageVector by lazy {
        strokedIcon("Person") {
            stroke {
                moveTo(15.5f, 8f)
                curveTo(15.5f, 9.93f, 13.93f, 11.5f, 12f, 11.5f)
                curveTo(10.07f, 11.5f, 8.5f, 9.93f, 8.5f, 8f)
                curveTo(8.5f, 6.07f, 10.07f, 4.5f, 12f, 4.5f)
                curveTo(13.93f, 4.5f, 15.5f, 6.07f, 15.5f, 8f)
                close()
                moveTo(5f, 19.5f)
                curveTo(5.6f, 16f, 8.4f, 14f, 12f, 14f)
                curveTo(15.6f, 14f, 18.4f, 16f, 19f, 19.5f)
            }
        }
    }

    val Crown: ImageVector by lazy {
        strokedIcon("Crown") {
            stroke {
                moveTo(4f, 18f)
                lineTo(20f, 18f)
                moveTo(4.5f, 15f)
                lineTo(3.5f, 7f)
                lineTo(8.5f, 11f)
                lineTo(12f, 5.5f)
                lineTo(15.5f, 11f)
                lineTo(20.5f, 7f)
                lineTo(19.5f, 15f)
                close()
            }
        }
    }

    val Star: ImageVector by lazy {
        strokedIcon("Star") {
            stroke {
                moveTo(12f, 3.8f)
                lineTo(14.5f, 8.9f)
                lineTo(20.1f, 9.7f)
                lineTo(16f, 13.6f)
                lineTo(17f, 19.2f)
                lineTo(12f, 16.5f)
                lineTo(7f, 19.2f)
                lineTo(8f, 13.6f)
                lineTo(3.9f, 9.7f)
                lineTo(9.5f, 8.9f)
                close()
            }
        }
    }

    val Sparkles: ImageVector by lazy {
        strokedIcon("Sparkles") {
            stroke {
                moveTo(11f, 4f)
                lineTo(12.6f, 8.4f)
                lineTo(17f, 10f)
                lineTo(12.6f, 11.6f)
                lineTo(11f, 16f)
                lineTo(9.4f, 11.6f)
                lineTo(5f, 10f)
                lineTo(9.4f, 8.4f)
                close()
                moveTo(18f, 14.5f)
                lineTo(18.7f, 16.3f)
                lineTo(20.5f, 17f)
                lineTo(18.7f, 17.7f)
                lineTo(18f, 19.5f)
                lineTo(17.3f, 17.7f)
                lineTo(15.5f, 17f)
                lineTo(17.3f, 16.3f)
                close()
            }
        }
    }

    val Footprint: ImageVector by lazy {
        strokedIcon("Footprint") {
            stroke {
                moveTo(12f, 20f)
                curveTo(16.4f, 20f, 20f, 16.4f, 20f, 12f)
                curveTo(20f, 7.6f, 16.4f, 4f, 12f, 4f)
                curveTo(7.6f, 4f, 4f, 7.6f, 4f, 12f)
                curveTo(4f, 16.4f, 7.6f, 20f, 12f, 20f)
                close()
                moveTo(8.5f, 12.2f)
                lineTo(11f, 14.7f)
                lineTo(16f, 9.7f)
            }
        }
    }

    val Catalog: ImageVector by lazy {
        strokedIcon("Catalog") {
            stroke {
                moveTo(4f, 7f)
                lineTo(20f, 7f)
                moveTo(4f, 12f)
                lineTo(20f, 12f)
                moveTo(4f, 17f)
                lineTo(14f, 17f)
            }
        }
    }

    val Sliders: ImageVector by lazy {
        strokedIcon("Sliders") {
            stroke {
                moveTo(4f, 7f)
                lineTo(9f, 7f)
                moveTo(13f, 7f)
                lineTo(20f, 7f)
                moveTo(11f, 5f)
                lineTo(11f, 9f)
                moveTo(4f, 17f)
                lineTo(13f, 17f)
                moveTo(17f, 17f)
                lineTo(20f, 17f)
                moveTo(15f, 15f)
                lineTo(15f, 19f)
            }
        }
    }

    val Backup: ImageVector by lazy {
        strokedIcon("Backup") {
            stroke {
                moveTo(12f, 4f)
                lineTo(12f, 14.5f)
                moveTo(8f, 10.5f)
                lineTo(12f, 14.5f)
                lineTo(16f, 10.5f)
                moveTo(5f, 16f)
                lineTo(5f, 19f)
                lineTo(19f, 19f)
                lineTo(19f, 16f)
            }
        }
    }

    val Help: ImageVector by lazy {
        strokedIcon("Help") {
            stroke {
                moveTo(12f, 20f)
                curveTo(16.4f, 20f, 20f, 16.4f, 20f, 12f)
                curveTo(20f, 7.6f, 16.4f, 4f, 12f, 4f)
                curveTo(7.6f, 4f, 4f, 7.6f, 4f, 12f)
                curveTo(4f, 16.4f, 7.6f, 20f, 12f, 20f)
                close()
                moveTo(9.8f, 9.5f)
                curveTo(9.8f, 8.2f, 10.8f, 7.3f, 12.1f, 7.3f)
                curveTo(13.4f, 7.3f, 14.3f, 8.1f, 14.3f, 9.3f)
                curveTo(14.3f, 10.6f, 12.1f, 11f, 12.1f, 12.8f)
                moveTo(12.1f, 16.1f)
                lineTo(12.1f, 16.4f)
            }
        }
    }

    val Issue: ImageVector by lazy {
        strokedIcon("Issue") {
            stroke {
                moveTo(12f, 4.2f)
                lineTo(20.2f, 18.8f)
                lineTo(3.8f, 18.8f)
                close()
                moveTo(12f, 9.8f)
                lineTo(12f, 13.8f)
                moveTo(12f, 16.3f)
                lineTo(12f, 16.6f)
            }
        }
    }

    val Chat: ImageVector by lazy {
        strokedIcon("Chat") {
            stroke {
                moveTo(5f, 5.5f)
                lineTo(19f, 5.5f)
                curveTo(20.1f, 5.5f, 21f, 6.4f, 21f, 7.5f)
                lineTo(21f, 15f)
                curveTo(21f, 16.1f, 20.1f, 17f, 19f, 17f)
                lineTo(10f, 17f)
                lineTo(5.5f, 20f)
                lineTo(5.5f, 17f)
                lineTo(5f, 17f)
                curveTo(3.9f, 17f, 3f, 16.1f, 3f, 15f)
                lineTo(3f, 7.5f)
                curveTo(3f, 6.4f, 3.9f, 5.5f, 5f, 5.5f)
                close()
            }
        }
    }

    val Database: ImageVector by lazy {
        strokedIcon("Database") {
            stroke {
                moveTo(5f, 7f)
                curveTo(5f, 5.3f, 8.1f, 4f, 12f, 4f)
                curveTo(15.9f, 4f, 19f, 5.3f, 19f, 7f)
                curveTo(19f, 8.7f, 15.9f, 10f, 12f, 10f)
                curveTo(8.1f, 10f, 5f, 8.7f, 5f, 7f)
                close()
                moveTo(5f, 7f)
                lineTo(5f, 17f)
                curveTo(5f, 18.7f, 8.1f, 20f, 12f, 20f)
                curveTo(15.9f, 20f, 19f, 18.7f, 19f, 17f)
                lineTo(19f, 7f)
                moveTo(5f, 12f)
                curveTo(5f, 13.7f, 8.1f, 15f, 12f, 15f)
                curveTo(15.9f, 15f, 19f, 13.7f, 19f, 12f)
            }
        }
    }

    val Shield: ImageVector by lazy {
        strokedIcon("Shield") {
            stroke {
                moveTo(12f, 3.5f)
                lineTo(19f, 6.3f)
                lineTo(19f, 11.7f)
                curveTo(19f, 16.1f, 15.9f, 19.3f, 12f, 20.8f)
                curveTo(8.1f, 19.3f, 5f, 16.1f, 5f, 11.7f)
                lineTo(5f, 6.3f)
                close()
                moveTo(9.2f, 12f)
                lineTo(11.2f, 14f)
                lineTo(15.2f, 10f)
            }
        }
    }

    val Info: ImageVector by lazy {
        strokedIcon("Info") {
            stroke {
                moveTo(12f, 20f)
                curveTo(16.4f, 20f, 20f, 16.4f, 20f, 12f)
                curveTo(20f, 7.6f, 16.4f, 4f, 12f, 4f)
                curveTo(7.6f, 4f, 4f, 7.6f, 4f, 12f)
                curveTo(4f, 16.4f, 7.6f, 20f, 12f, 20f)
                close()
                moveTo(12f, 11f)
                lineTo(12f, 16f)
                moveTo(12f, 7.8f)
                lineTo(12f, 8.2f)
            }
        }
    }

    val ExternalLink: ImageVector by lazy {
        strokedIcon("ExternalLink") {
            stroke(strokeWidth = 2f) {
                moveTo(6f, 18f)
                lineTo(18f, 6f)
                moveTo(7f, 6f)
                lineTo(18f, 6f)
                lineTo(18f, 17f)
            }
        }
    }

    val ChevronRight: ImageVector by lazy {
        strokedIcon("ChevronRight") {
            stroke(strokeWidth = 2f) {
                moveTo(9.5f, 6.5f)
                lineTo(15f, 12f)
                lineTo(9.5f, 17.5f)
            }
        }
    }
}

@Composable
internal fun SettingsIconBadge(
    icon: ImageVector,
    tint: Color,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .size(32.dp)
            .clip(RoundedCornerShape(9.dp))
            .background(tint.copy(alpha = 0.14f)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = tint,
            modifier = Modifier.size(18.dp),
        )
    }
}
