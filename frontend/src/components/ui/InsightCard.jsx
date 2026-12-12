import React, { useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Collapse from '@mui/material/Collapse';
import Link from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import RadarIcon from '@mui/icons-material/Radar';
import ShieldOutlinedIcon from '@mui/icons-material/ShieldOutlined';
import { alpha } from '@mui/material/styles';

const iconBySeverity = {
    positive: <TrendingUpIcon fontSize="small" />,
    caution: <ErrorOutlineIcon fontSize="small" />,
    neutral: <RadarIcon fontSize="small" />
};

const typeLabel = {
    performance: 'Performance',
    concentration: 'Concentration',
    risk: 'Risk',
    marketNews: 'Market News',
    macro: 'Macro context',
    action: 'Review',
    watchpoint: 'Watchpoint'
};

const relevanceLabel = {
    direct: 'Direct portfolio fact',
    indirect: 'Possible indirect link',
    general: 'General market context'
};

export default function InsightCard({ card, relatedNames = [] }) {
    const [expanded, setExpanded] = useState(false);
    const severity = card?.severity || 'neutral';
    const tone = severity === 'positive' ? 'success.main' : severity === 'caution' ? 'warning.main' : 'primary.main';
    const toneKey = severity === 'positive' ? 'success' : severity === 'caution' ? 'warning' : 'primary';
    const message = card?.message || '';
    const whyItMatters = card?.whyItMatters || '';
    const portfolioImpact = card?.portfolioImpact || '';
    const recommendedReview = card?.recommendedReview || '';
    const limitations = Array.isArray(card?.limitations) ? card.limitations : [];
    const combinedMessage = [card?.whatHappened, whyItMatters, portfolioImpact, recommendedReview]
        .filter(Boolean).join(' ') || message;
    const visibleImpact = portfolioImpact || message || combinedMessage;
    const shortMessage = visibleImpact.length > 112 ? `${visibleImpact.slice(0, 109).trim()}...` : visibleImpact;
    const evidence = Array.isArray(card?.evidence) ? card.evidence : [];
    const hasMore = combinedMessage.length > 112 || relatedNames.length > 0
        || Boolean(whyItMatters) || evidence.length > 0 || Boolean(card?.evidenceSummary)
        || (Array.isArray(card?.limitations) && card.limitations.length > 0);

    return (
        <Box sx={(theme) => ({
            position: 'relative',
            p: { xs: 1.35, sm: 1.55 },
            borderRadius: 2,
            background: `linear-gradient(180deg, ${alpha(theme.palette[toneKey].main, 0.045)}, rgba(255,255,255,0.86))`,
            border: `1px solid ${alpha(theme.palette[toneKey].main, 0.12)}`,
            boxShadow: '0 10px 28px rgba(15, 23, 42, 0.04)',
            transition: 'transform 180ms ease, box-shadow 180ms ease',
            '&:hover': {
                transform: 'translateY(-1px)',
                boxShadow: '0 16px 38px rgba(15, 23, 42, 0.07)'
            }
        })}>
            <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.1 }}>
                <Box sx={(theme) => ({
                    width: 30,
                    height: 30,
                    borderRadius: 1.5,
                    display: 'grid',
                    placeItems: 'center',
                    color: tone,
                    bgcolor: alpha(theme.palette[toneKey].main, 0.09),
                    flexShrink: 0
                })}>
                    {iconBySeverity[severity] || <ShieldOutlinedIcon fontSize="small" />}
                </Box>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, alignItems: 'center', mb: 0.55 }}>
                        <Box sx={{ minWidth: 0 }}>
                            <Typography sx={{ color: 'text.primary', fontSize: 14.5, fontWeight: 760, lineHeight: 1.25 }}>{card.title}</Typography>
                            {card.relevanceLevel ? (
                                <Chip
                                    size="small"
                                    label={relevanceLabel[card.relevanceLevel] || relevanceLabel.general}
                                    title={card.relevanceReason || ''}
                                    sx={{ mt: 0.5, height: 20, fontSize: 9.5, fontWeight: 700 }}
                                />
                            ) : null}
                        </Box>
                        <Chip label={typeLabel[card.type] || card.type || 'Insight'} size="small" sx={{ height: 21, fontSize: 10, fontWeight: 700, flexShrink: 0, bgcolor: 'rgba(255,255,255,0.7)' }} />
                    </Box>
                    {!expanded ? (
                        <Typography sx={{ color: 'text.secondary', fontSize: 12.8, lineHeight: 1.5 }}>{shortMessage}</Typography>
                    ) : null}
                    {!expanded && recommendedReview ? (
                        <Typography sx={{ color: 'text.secondary', fontSize: 11.8, lineHeight: 1.45, mt: 0.55 }}>
                            <Box component="span" sx={{ color: 'text.primary', fontWeight: 800 }}>Review next:</Box> {recommendedReview}
                        </Typography>
                    ) : null}
                    <Collapse in={expanded} timeout="auto" unmountOnExit>
                        <Box sx={(theme) => ({ mt: 1, pt: 1, borderTop: `1px solid ${alpha(theme.palette.divider, 0.72)}` })}>
                            {card?.whatHappened && card?.type !== 'macro' ? (
                                <Typography sx={{ color: 'text.secondary', fontSize: 12, mb: 0.75 }}>
                                    <Box component="span" sx={{ color: 'text.primary', fontWeight: 800 }}>What happened:</Box> {card.whatHappened}
                                </Typography>
                            ) : null}
                            {whyItMatters ? (
                                <Typography sx={{ color: 'text.secondary', fontSize: 12, mb: 0.75 }}>
                                    <Box component="span" sx={{ color: 'text.primary', fontWeight: 800 }}>Why it matters:</Box> {whyItMatters}
                                </Typography>
                            ) : null}
                            {portfolioImpact ? (
                                <Typography sx={{ color: 'text.secondary', fontSize: 12, mb: 0.75 }}>
                                    <Box component="span" sx={{ color: 'text.primary', fontWeight: 800 }}>Potential relevance:</Box> {portfolioImpact}
                                </Typography>
                            ) : null}
                            {recommendedReview ? (
                                <Typography sx={{ color: 'text.secondary', fontSize: 12, mb: 0.75 }}>
                                    <Box component="span" sx={{ color: 'text.primary', fontWeight: 800 }}>Review next:</Box> {recommendedReview}
                                </Typography>
                            ) : null}
                            {relatedNames.length ? (
                                <Typography sx={{ color: 'text.secondary', fontSize: 12 }}>
                                    Related funds: <Box component="span" sx={{ color: 'text.primary', fontWeight: 700 }}>{relatedNames.join(', ')}</Box>
                                </Typography>
                            ) : null}
                            {card?.relevanceReason && card?.type !== 'macro' ? (
                                <Typography sx={{ color: 'text.secondary', fontSize: 12, mt: relatedNames.length ? 0.75 : 0 }}>
                                    Relevance: {card.relevanceReason}
                                </Typography>
                            ) : null}
                            {limitations.length ? (
                                <Typography sx={{ color: 'text.secondary', fontSize: 12, mt: 0.4 }}>
                                    <Box component="span" sx={{ color: 'text.primary', fontWeight: 800 }}>{limitations.length === 1 ? 'Limitation:' : 'Limitations:'}</Box> {limitations.join(' ')}
                                </Typography>
                            ) : null}
                            {evidence.length ? (
                                <Box sx={{ mt: 0.75 }}>
                                    <Typography sx={{ color: 'text.primary', fontSize: 12, fontWeight: 800, mb: 0.35 }}>Evidence</Typography>
                                    {evidence.map((item) => (
                                        <Box key={item.id} sx={{ mb: 0.45 }}>
                                            <Link href={item.sourceUrl} target="_blank" rel="noopener noreferrer" underline="hover" sx={{ display: 'block', fontSize: 12 }}>
                                                {item.title}
                                            </Link>
                                            <Typography sx={{ color: 'text.secondary', fontSize: 10.8 }}>
                                                Source: {item.sourceName} · Published: {item.publishedAt
                                                    ? new Date(item.publishedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
                                                    : 'date unavailable'} · Topic: {item.topic || card.title}
                                            </Typography>
                                            {Array.isArray(item.sources) && item.sources.length > 1 ? (
                                                <Typography sx={{ color: 'text.secondary', fontSize: 10.8 }}>
                                                    Also reported by {item.sources.filter((source) => source.sourceUrl !== item.sourceUrl).map((source) => (
                                                        <Link key={source.sourceUrl} href={source.sourceUrl} target="_blank" rel="noopener noreferrer" underline="hover" sx={{ mr: 0.5 }}>
                                                            {source.sourceName}
                                                        </Link>
                                                    ))}
                                                </Typography>
                                            ) : null}
                                        </Box>
                                    ))}
                                    {card?.evidenceSummary ? (
                                        <Typography sx={{ color: 'text.secondary', fontSize: 11.5, mt: 0.35 }}>
                                            Summary: {card.evidenceSummary}
                                        </Typography>
                                    ) : null}
                                </Box>
                            ) : null}
                            {!evidence.length && card?.evidenceSummary ? (
                                <Typography sx={{ color: 'text.secondary', fontSize: 12, mt: 0.6 }}>
                                    <Box component="span" sx={{ color: 'text.primary', fontWeight: 800 }}>Evidence:</Box> {card.evidenceSummary}
                                </Typography>
                            ) : null}
                            <Typography sx={{ color: 'text.secondary', fontSize: 12, mt: relatedNames.length || evidence.length ? 0.75 : 0 }}>
                                <Box component="span" sx={{ color: 'text.primary', fontWeight: 800 }}>Source confidence: {card?.sourceConfidence || 'not assessed'}.</Box>{' '}
                                {card?.sourceConfidenceReason || 'Source authenticity has not been assessed.'}
                            </Typography>
                            <Typography sx={{ color: 'text.secondary', fontSize: 12, mt: 0.4 }}>
                                <Box component="span" sx={{ color: 'text.primary', fontWeight: 800 }}>Portfolio-impact confidence: {card?.portfolioImpactConfidence || 'not assessed'}.</Box>{' '}
                                {card?.portfolioImpactConfidenceReason || 'Portfolio impact has not been established.'}
                            </Typography>
                        </Box>
                    </Collapse>
                    {hasMore ? (
                        <Button size="small" onClick={() => setExpanded((value) => !value)} sx={{ mt: 0.55, px: 0, minHeight: 26, fontSize: 12.5 }}>
                            {expanded ? 'Less detail' : 'Details'}
                        </Button>
                    ) : null}
                </Box>
            </Box>
        </Box>
    );
}
