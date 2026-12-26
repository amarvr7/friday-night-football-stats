import { useState, useEffect, useMemo } from 'react';
import {
    collection,
    doc,
    onSnapshot,
    query,
    orderBy
} from 'firebase/firestore';
import { db, PROJECT_ID, COLLECTIONS } from '../services/firebase';
import { calculateStreaks, getPlayerStats, getAvailableSeasons, getDefaultSeason } from '../utils/helpers';
import { DEFAULT_RATING_WEIGHTS, deduplicateMatches } from '../utils/statsEngine';

export default function useAppModel(user, loggedIn) {
    const [players, setPlayers] = useState([]);
    const [matches, setMatches] = useState([]);
    const [checkins, setCheckins] = useState([]);
    const [upcomingTeams, setUpcomingTeams] = useState(null);
    const [ratingWeights, setRatingWeights] = useState(DEFAULT_RATING_WEIGHTS);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        if (!user || !loggedIn) return;

        // 1. Players Listener
        const qPlayers = query(collection(db, 'artifacts', PROJECT_ID, 'public', 'data', COLLECTIONS.PLAYERS));
        const unsubPlayers = onSnapshot(qPlayers, (snapshot) => {
            setPlayers(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
            // Consider granular loading states if needed, for now we just unset loading at the end of the chain or keep it simple
            setLoading(false);
        }, (error) => {
            console.error("Firebase permission error on players:", error);
            setLoading(false);
        });

        // 2. Matches Listener (deduplicated against rapid duplicate submissions)
        const qMatches = query(collection(db, 'artifacts', PROJECT_ID, 'public', 'data', COLLECTIONS.MATCHES));
        const unsubMatches = onSnapshot(qMatches, (snapshot) => {
            const mList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            setMatches(deduplicateMatches(mList));
        }, (error) => console.error("Firebase error on matches:", error));

        // 3. Checkins Listener
        const qCheckins = query(collection(db, 'artifacts', PROJECT_ID, 'public', 'data', COLLECTIONS.CHECKINS), orderBy("timestamp", "asc"));
        const unsubCheckins = onSnapshot(qCheckins, (snapshot) => {
            setCheckins(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
        }, (error) => console.error("Firebase error on checkins:", error));

        // 4. Upcoming Teams Listener
        const unsubUpcoming = onSnapshot(doc(db, 'artifacts', PROJECT_ID, 'public', 'data', COLLECTIONS.SETTINGS, 'currentTeams'), (doc) => {
            if (doc.exists()) setUpcomingTeams(doc.data());
            else setUpcomingTeams(null);
        }, (error) => console.error("Firebase error on upcoming teams:", error));

        // 5. Configurable Match Contribution Rating Weights Listener
        const unsubRatingConfig = onSnapshot(doc(db, 'artifacts', PROJECT_ID, 'public', 'data', COLLECTIONS.SETTINGS, 'ratingConfig'), (docSnap) => {
            if (docSnap.exists() && docSnap.data().weights) {
                setRatingWeights({ ...DEFAULT_RATING_WEIGHTS, ...docSnap.data().weights });
            } else {
                setRatingWeights(DEFAULT_RATING_WEIGHTS);
            }
        }, (error) => console.error("Firebase error on ratingConfig:", error));

        return () => {
            unsubPlayers();
            unsubMatches();
            unsubCheckins();
            unsubUpcoming();
            unsubRatingConfig();
        };
    }, [user, loggedIn]);

    // Derived Data (ranked by smoothed 0-10 Match Rating, then wins & goal contributions)
    const sortedPlayers = useMemo(() => {
        return [...players].sort((a, b) => {
            const bStats = getPlayerStats(b, matches, 'all', ratingWeights);
            const aStats = getPlayerStats(a, matches, 'all', ratingWeights);
            if (bStats.standingsRating !== aStats.standingsRating) {
                return bStats.standingsRating - aStats.standingsRating;
            }
            if (bStats.avgMatchRating !== aStats.avgMatchRating) {
                return bStats.avgMatchRating - aStats.avgMatchRating;
            }
            if (bStats.wins !== aStats.wins) return bStats.wins - aStats.wins;
            return bStats.goalContrib - aStats.goalContrib;
        });
    }, [players, matches, ratingWeights]);

    const playerStreaks = useMemo(() => {
        const streaks = {};
        players.forEach(p => {
            streaks[p.id] = calculateStreaks(p, matches);
        });
        return streaks;
    }, [players, matches]);

    const availableSeasons = useMemo(
        () => getAvailableSeasons(matches, players),
        [matches, players]
    );

    const defaultSeason = useMemo(
        () => getDefaultSeason(matches),
        [matches]
    );

    return {
        players,
        matches,
        checkins,
        upcomingTeams,
        ratingWeights,
        loading,
        sortedPlayers,
        playerStreaks,
        availableSeasons,
        defaultSeason
    };
}
